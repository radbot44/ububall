'use strict';
/* Deterministic, bounded team search + optional UBNN neural value/policy inference.
   Every world (rink, goals and ice) gets its own CPU, built on that world's physics; the exported
   one is Standard's, and `plan` plans on the world of the state's rules. */
const P = typeof globalThis.ububallPhysics === 'object' && globalThis.ububallPhysics ? globalThis.ububallPhysics : require('./ububall-physics.js');
const M = typeof globalThis.ububallMatch === 'object' && globalThis.ububallMatch ? globalThis.ububallMatch : require('./ububall-match.js');
const Rules = typeof globalThis.ububallRules === 'object' && globalThis.ububallRules ? globalThis.ububallRules : require('./ububall-rules.js');
const MODULES = [
  require('./cpu/constants.js'), require('./cpu/kinematics.js'), require('./cpu/threat.js'), require('./cpu/nn.js'),
  require('./cpu/baseline.js'), require('./cpu/candidates.js'), require('./cpu/evaluate.js'), require('./cpu/opponent.js'),
  require('./cpu/lookahead.js'), require('./cpu/search.js')
];
// Loaded neural weights, shared by every world's CPU.
const nnStore = { model: null };

// The world seen from its other end: the same rink with its goals swapped.
function mirrored(physics) {
  const w = physics.world;
  return physics.forWorld({ width: w.width, height: w.height, corner: w.corner, goals: [w.goals[1], w.goals[0]], ballFriction: w.ballFriction, ubuFriction: w.ubuFriction, tuning: w.tuning });
}
function build(physics) {
  const K = { P: physics, M, Rules, nnStore, mirror: () => forWorld(mirrored(physics)) };
  for (const make of MODULES) Object.assign(K, make(K));
  return Object.freeze({
    LEVELS: K.LEVELS, LEVEL_LABELS: K.LEVEL_LABELS, WEIGHTS: K.WEIGHTS, WOBBLE: K.WOBBLE, COMPLEX: K.COMPLEX, SEARCH_TICKS: K.SEARCH_TICKS, HOLD: K.HOLD, GUARD: K.GUARD,
    NN_MAGIC: K.NN_MAGIC, NN_FORMAT: K.NN_FORMAT, NN_INPUT_DIM: K.NN_INPUT_DIM, NN_HIDDEN_DIM: K.NN_HIDDEN_DIM, NN_VALUE_DIM: K.NN_VALUE_DIM,
    NN_POLICY_DIM: K.NN_POLICY_DIM, NN_ROW_FLOATS: K.NN_ROW_FLOATS, Y_FLIP_OBS_INDICES: K.Y_FLIP_OBS_INDICES, Y_FLIP_POL_INDICES: K.Y_FLIP_POL_INDICES,
    NN_FORMAT_V3: K.NN_FORMAT_V3, NN_V3_INPUT_DIM: K.NN_V3_INPUT_DIM, NN_V3_POLICY_DIM: K.NN_V3_POLICY_DIM, NN_V3_ROW_FLOATS: K.NN_V3_ROW_FLOATS,
    NN_FORMAT_V4: K.NN_FORMAT_V4, NN_V4_UBU_DIM: K.NN_V4_UBU_DIM, NN_V4_LIVE_DIM: K.NN_V4_LIVE_DIM, NN_V4_RULES_DIM: K.NN_V4_RULES_DIM,
    NN_V4_ENTITY_HIDDEN: K.NN_V4_ENTITY_HIDDEN, NN_V4_TRUNK_HIDDEN: K.NN_V4_TRUNK_HIDDEN, NN_V4_HEADS: K.NN_V4_HEADS,
    NN_V4_TRUNK_BLOCKS: K.NN_V4_TRUNK_BLOCKS, NN_V4_VALUE_DIM: K.NN_V4_VALUE_DIM, NN_V4_POLICY_PER_UBU: K.NN_V4_POLICY_PER_UBU,
    LIVE_V4_START: K.LIVE_V4_START, RULES_V4_START: K.RULES_V4_START, NN_V4_OBS_DIM: K.NN_V4_OBS_DIM, NN_V4_POLICY_DIM: K.NN_V4_POLICY_DIM, NN_V4_ROW_FLOATS: K.NN_V4_ROW_FLOATS,
    Y_FLIP_UBU_V4: K.Y_FLIP_UBU_V4, Y_FLIP_LIVE_V4: K.Y_FLIP_LIVE_V4, Y_FLIP_OBS_V4: K.Y_FLIP_OBS_V4, Y_FLIP_POL_V4: K.Y_FLIP_POL_V4,
    encodeObservationV4: K.encodeObservationV4, encodePlansV4: K.encodePlansV4, decodePolicyPlansV4: K.decodePolicyPlansV4,
    rulesFamiliarityV4: K.rulesFamiliarityV4, rulesInfoV4: K.rulesInfoV4,
    NN_MAX_INPUT_DIM: K.NN_MAX_INPUT_DIM, NN_CAPS: K.NN_CAPS, MAX_SLOTS: K.MAX_SLOTS, Y_FLIP_OBS_V3: K.Y_FLIP_OBS_V3, Y_FLIP_POL_V3: K.Y_FLIP_POL_V3,
    roleOrderV3: K.roleOrderV3, encodePlansV3: K.encodePlansV3, modelSupportsRules: K.modelSupportsRules, rulesCapabilities: K.rulesCapabilities,
    teamRange: K.teamRange, roles: K.roles, buildOpponentResponses: K.buildOpponentResponses, planBasinKey: K.planBasinKey,
    randomSource: K.randomSource, legacy: K.legacy, decided: K.decided, plan: K.plan, planAsync: K.planAsync, aim: K.aim, strike: K.strike, goalStrike: K.goalStrike,
    behindBall: K.behindBall, isPointBlank: K.isPointBlank, evaluate: K.evaluate, features: K.features, FEATURE_NAMES: K.FEATURE_NAMES,
    options: K.options, segmentBlocked: K.segmentBlocked, cpuPlans: K.cpuPlans, baseline: K.cpuPlans,
    shotConePoint: K.shotConePoint, goalPocketPoint: K.goalPocketPoint, canOccupyCrease: K.canOccupyCrease, traceIncomingShot: K.traceIncomingShot,
    traceMovingBall: K.traceMovingBall, guardCoversSegment: K.guardCoversSegment, assessOpponentThreat: K.assessOpponentThreat,
    scanGoalAperture: K.scanGoalAperture, jointTeamPlays: K.jointTeamPlays, learnedOpponentResponse: K.learnedOpponentResponse,
    learnedOpponentResponses: K.learnedOpponentResponses, encodeObservation: K.encodeObservation, encodeState: K.encodeState,
    encodePlans: K.encodePlans, decodePolicyPlans: K.decodePolicyPlans, parseWeights: K.parseWeights, loadWeights: K.loadWeights,
    clearWeights: K.clearWeights, hasWeights: K.hasWeights, forward: K.forward,
    syncSlidesFromBodies: K.syncSlidesFromBodies, strikeAccess: K.strikeAccess, coneCover: K.coneCover, physics
  });
}
const cpus = new WeakMap();
function forWorld(physics) {
  let cpu = cpus.get(physics);
  if (!cpu) { cpu = build(physics); cpus.set(physics, cpu); }
  return cpu;
}
// The CPU for a match's rules.
function forRules(rules) { return forWorld(M.physics(P, rules)); }
const standard = forWorld(P);
const api = Object.freeze({
  ...standard,
  // Plans on the world of the state's rules.
  plan(input, team, config) { return forRules(input.rules).plan(input, team, config); },
  planAsync(input, team, config, yieldTurn) { return forRules(input.rules).planAsync(input, team, config, yieldTurn); },
  forWorld, forRules
});

if (typeof globalThis !== 'undefined') globalThis.ububallCPU = api;
if (typeof module === 'object' && module.exports) module.exports = api;
