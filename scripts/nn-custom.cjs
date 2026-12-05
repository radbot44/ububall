'use strict';
/**
 * Shared helpers for the offline UBNN scripts (nn-generate, nn-eval and the studies):
 *   - world-safe CPU access through `C.forRules(state.rules)` (the shared/cpu modules are world factories),
 *   - match states for any resolved ruleset with 1..8 ubus a side (`M.kickoff` / `M.resetToKickoff`),
 *   - the stratified eight-family Custom curriculum (docs/cpu-experiments.md, "Train Custom Ballistic"),
 *   - Cloud Batch / Cloud Run Jobs task-array sharding (`--task-index`, `--task-count`).
 */
const fs = require('node:fs');
const path = require('node:path');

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

// Seed ranges kept disjoint so training, sweeps and the final report never share a match.
const SEED_RANGES = Object.freeze({
  train: Object.freeze([100000, 799999]),
  sweep: Object.freeze([800000, 849999]),
  heldOut: Object.freeze([900000, 949999])
});

function pickFamily(u) {
  let acc = 0;
  for (const [name, weight] of FAMILIES) {
    acc += weight;
    if (u < acc) return name;
  }
  return FAMILIES[0][0];
}

// Stratified family for match `index`: every 50 consecutive matches follow the family shares exactly,
// interleaved (stride 7, coprime to 50) so short runs still see every family.
const STRATA = (() => {
  const out = [];
  for (const [name, weight] of FAMILIES) for (let i = 0; i < Math.round(weight * 50); i++) out.push(name);
  if (out.length !== 50) throw new Error('Curriculum shares must sum to 1.');
  return Object.freeze(out);
})();
function stratifiedFamily(index) { return STRATA[((index * 7) % 50 + 50) % 50]; }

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
    // A single-task run owns shard_NN.bin only, never another task's shard_tNNN_*.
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

/** A legal defaults-3 ruleset of the given curriculum family, deterministic in `seed`. */
function sampleCustomRuleset(seed, requestedFamily = null) {
  const rng = C.randomSource((seed ^ 0x517cc1b7) >>> 0);
  const family = requestedFamily || pickFamily(rng());
  if (family === 'anchor_standard_pulse') {
    const ids = ['standard', 'pulse', 'classic', 'classic-pulse'];
    return { family, rules: Rules.builtIn(ids[Math.floor(rng() * ids.length)]) };
  }
  for (let attempt = 0; attempt < 24; attempt++) {
    const timed = rng() < 0.38;
    const equal = rng() < 0.20;
    const s = {
      turn: timed ? { end: 'time', ticks: randInt(rng, 120, 480, 24) } : { end: 'settle', ticks: 240 },
      stats: { mode: equal ? 'equal' : 'dna', ...(equal ? {} : { strength: randInt(rng, 50, 140, 10) }) },
      supers: { enabled: rng() >= 0.15 },
      rink: { width: 880, height: 480, corner: 100 },
      goals: { left: { width: 140, offset: 0, depth: 38, crease: 80 }, right: { width: 140, offset: 0, depth: 38, crease: 80 } },
      roster: { left: { count: 3, formation: null }, right: { count: 3, formation: null } },
      ice: { ballFriction: 85, ubuFriction: 100 },
      victory: { goals: 5, time: null, turns: null, margin: 1, deuce: false, tiebreak: 'sudden-death' }
    };
    if (family === 'small_rosters') {
      const [l, r] = [[1, 1], [2, 2], [1, 2], [2, 1]][Math.floor(rng() * 4)];
      s.roster.left.count = l; s.roster.right.count = r;
      s.rink.width = randInt(rng, 600, 1080, 20);
      s.rink.height = randInt(rng, 320, 560, 20);
      s.rink.corner = Math.min(120, Math.floor(Math.min(s.rink.width, s.rink.height) * 0.22 / 5) * 5);
    } else if (family === 'large_rosters') {
      const c = randInt(rng, 4, 8);
      s.roster.left.count = c; s.roster.right.count = rng() < 0.65 ? c : randInt(rng, 4, 8);
      s.rink.width = randInt(rng, 920, 1520, 20);
      s.rink.height = randInt(rng, 500, 840, 20);
      s.rink.corner = randInt(rng, 60, 160, 10);
    } else if (family === 'uneven_rosters') {
      const a = randInt(rng, 1, 4), b = randInt(rng, Math.max(a + 1, 3), 8);
      const swap = rng() < 0.5;
      s.roster.left.count = swap ? b : a; s.roster.right.count = swap ? a : b;
      s.rink.width = randInt(rng, 840, 1360, 20);
      s.rink.height = randInt(rng, 460, 760, 20);
    } else if (family === 'offset_asymmetric_goals') {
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
    } else if (family === 'extreme_physics') {
      s.ice.ballFriction = randInt(rng, 15, 220, 5);
      s.ice.ubuFriction = randInt(rng, 45, 220, 5);
      s.ball = { radius: randInt(rng, 8, 28, 2), mass: randFloat(rng, 0.5, 2.8, 2), bounce: randFloat(rng, 0.65, 1.35, 2), curve: randFloat(rng, 0.02, 0.16, 3) };
      s.ubu = { radius: randInt(rng, 18, 33), launch: randInt(rng, 460, 1320, 20), curve: randFloat(rng, 0.02, 0.15, 3) };
      s.surfaces = { wall: { restitution: randFloat(rng, 0.55, 0.98, 2), meteorBank: rng() >= 0.25 } };
    } else if (family === 'tuned_supers_mechanics') {
      s.supers.enabled = rng() >= 0.20;
      if (s.supers.enabled) {
        s.supers.meter = { threshold: randInt(rng, 50, 100, 10), rate: randFloat(rng, 0.5, 2.0, 2) };
        for (const k of ['stalwart', 'knockout', 'sticky', 'cannonball', 'magnet', 'colossus', 'shockwave', 'ghost']) {
          if (rng() < 0.25) s.supers[k] = { enabled: false };
        }
        if (rng() < 0.4) s.supers.knockout = { ...(s.supers.knockout || {}), stunTurns: randInt(rng, 1, 3) };
      }
      s.mechanics = {
        guard: { enabled: rng() >= 0.22 },
        iron: { enabled: rng() >= 0.25 },
        fire: { enabled: rng() >= 0.15 },
        crease: { enabled: rng() >= 0.15, penaltyTurns: randInt(rng, 1, 3) }
      };
    } else if (family === 'clock_turn_deuce') {
      const pick = rng(), tiebreak = () => ['sudden-death', 'draw', 'margin'][Math.floor(rng() * 3)];
      if (pick < 0.40) {
        s.victory = { goals: rng() < 0.7 ? randInt(rng, 3, 6) : null, time: randInt(rng, 20 * 240, 75 * 240, 240), turns: null, margin: rng() < 0.35 ? 2 : 1, deuce: false, tiebreak: tiebreak() };
      } else if (pick < 0.75) {
        s.victory = { goals: rng() < 0.7 ? randInt(rng, 3, 6) : null, time: null, turns: randInt(rng, 10, 32, 2), margin: 1, deuce: false, tiebreak: tiebreak() };
      } else {
        s.victory = { goals: randInt(rng, 3, 5), time: null, turns: null, margin: randInt(rng, 1, 3), deuce: true, tiebreak: 'margin' };
      }
    }
    try {
      const rules = Rules.resolve({ defaults: Rules.DEFAULTS, settings: s });
      if (Rules.problems(rules.settings).length === 0) return { family, rules };
    } catch {
      // Geometry or radius combination rejected; draw again.
    }
  }
  return { family: 'anchor_standard_pulse', rules: Rules.builtIn('standard') };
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
    // Large DNA sizes overflow a tight rink half: use equal-size ubus instead.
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
  FAMILIES, FAMILY_NAMES, SEED_RANGES, pickFamily, stratifiedFamily, parseShardTaskArgs, cleanTaskOutputs,
  geomHintsFor, sampleCustomRuleset, makeMatchState, resetKickoff
};
