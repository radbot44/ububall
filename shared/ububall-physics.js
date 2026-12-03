'use strict';
/* Deterministic 240 Hz rigid-body & spin rink physics. See docs/ububall.md.
   Every world (rink, goals and ice) gets its own physics instance; the exported one is Standard's.
   `forWorld(spec)` returns the instance for another world, built once and kept. */
const constants = require('./physics/constants.js');
const buildCollide = require('./physics/collide.js');
const buildStep = require('./physics/step.js');
const buildTurn = require('./physics/turn.js');

// A world in physics terms: playable size, corner radius, each end's goal (index 0 is the left end,
// which team 0 defends) as mouth width, centre offset from the rink's middle (down is positive) and
// depth and crease radius, and the ice's friction for the ball and for ubus (a multiplier of their standard friction).
const STANDARD_WORLD = Object.freeze({
  width: 880, height: 480, corner: 100,
  goals: Object.freeze([Object.freeze({ width: 140, offset: 0, depth: 38, crease: 80 }), Object.freeze({ width: 140, offset: 0, depth: 38, crease: 80 })]),
  ballFriction: 85, ubuFriction: 1
});
const WORLD_KEYS = ['width', 'height', 'corner', 'goals', 'ballFriction', 'ubuFriction'];

function worldKey(spec) {
  return [spec.width, spec.height, spec.corner, ...spec.goals.flatMap(g => [g.width, g.offset, g.depth, g.crease]), spec.ballFriction, spec.ubuFriction, JSON.stringify(spec.tuning ?? {})].join();
}
// Rink coordinates keep the top-left corner of the ice at (60, 60) for every size.
function geometry(spec) {
  const left = 60, top = 60, right = left + spec.width, bottom = top + spec.height;
  const cx = left + spec.width / 2, cy = top + spec.height / 2;
  const goals = Object.freeze(spec.goals.map(g => Object.freeze({ top: cy + g.offset - g.width / 2, bottom: cy + g.offset + g.width / 2, mid: cy + g.offset, depth: g.depth, crease: g.crease })));
  const standard = left === 60 && right === 940 && top === 60 && bottom === 540 && spec.corner === 100;
  // The 5:3 box (the canvas's shape) that shows the rink and its nets, centred on the rink: exactly
  // 0, 0, 1000 x 600 for the standard rink. It does not affect play.
  const net = Math.max(60, ...spec.goals.map(g => g.depth + 22));
  const fw = Math.max(spec.width + 2 * net, (spec.height + 120) * 5 / 3);
  const frame = Object.freeze({ x: cx - fw / 2, y: cy - fw * 3 / 10, w: fw, h: fw * 3 / 5 });
  return Object.freeze({ left, right, top, bottom, corner: spec.corner, cx, cy, goals, standard, frame });
}
function build(spec) {
  const world = Object.freeze({ ...spec, tuning: Object.freeze({ ...spec.tuning }), key: worldKey(spec), rink: geometry(spec) });
  const C = constants.build(world);
  const X = buildCollide(C);
  const S = buildStep(C, X);
  const T = buildTurn(C, X, S);
  return Object.freeze({
    VERSION: C.VERSION, world, option: C.option, superEnabled: C.superEnabled, rink: C.rink, DT: C.DT, BASE_LAUNCH_SPEED: C.BASE_LAUNCH_SPEED, IMPULSE: C.IMPULSE, SKATER_CURVE: C.SKATER_CURVE,
    BASE_MAX_SPIN: C.BASE_MAX_SPIN, SPIN_DECAY: C.SPIN_DECAY, SETTLED_SPIN_DECAY: C.SETTLED_SPIN_DECAY, AIR_DRAG: C.AIR_DRAG,
    STRIKE_GAIN: C.STRIKE_GAIN, CLOSE_SPIN_GAIN: C.CLOSE_SPIN_GAIN, STRIKE_POWER: C.STRIKE_POWER, STRIKE_MIN_SPEED: C.STRIKE_MIN_SPEED,
    SPIN_STRIKE_MIN_OMEGA: C.SPIN_STRIKE_MIN_OMEGA, SURFACES: C.SURFACES, SUPERS: C.SUPERS, DAZE: C.DAZE, SIZE: C.SIZE,
    ICE_BITE: C.ICE_BITE, CARVE_DRIVE: C.CARVE_DRIVE, TRUE_GLIDE: C.TRUE_GLIDE, TEMPERED_SHOT: C.TEMPERED_SHOT, SWEET_SPOT: C.SWEET_SPOT,
    BOARD_SPRING: C.BOARD_SPRING, TAPE_TO_TAPE: C.TAPE_TO_TAPE, PACK_DRAFT: C.PACK_DRAFT, SUPER: C.SUPER, HEAT: C.HEAT,
    FIRE_TICKS: C.FIRE_TICKS, IRON_COOLDOWN_TICKS: C.IRON_COOLDOWN_TICKS, SNAP: C.SNAP, RIM: C.RIM, TAILGATE: C.TAILGATE, HIP_CLIP: C.HIP_CLIP, DRIBBLE: C.DRIBBLE,
    tailgateFactor: C.tailgateFactor, carveDriveBoost: C.carveDriveBoost, ballOnFire: C.ballOnFire, ballCurveFactor: C.ballCurveFactor,
    holder: C.holder, ballHitRadius: C.ballHitRadius, dazeSlow: C.dazeSlow, multiplier: C.multiplier, launchSpeed: C.launchSpeed, colossusProgress: C.colossusProgress,
    syncEffectiveStats: C.syncEffectiveStats, applyStats: C.applyStats, applyDoubledGuard: X.applyDoubledGuard,
    spawn: C.spawn, makeUbu: C.makeUbu, makeBall: C.makeBall, setStriker: C.setStriker, clearStriker: C.clearStriker, clearHeat: C.clearHeat,
    kickoff: C.kickoff, endSuper: X.endSuper, superMastery: C.superMastery, step: S.step, stepPostGoal: T.stepPostGoal,
    launch: T.launch, settled: T.settled, stop: T.stop, ballRun: T.ballRun, wouldScore: T.wouldScore,
    triggerShockwave: X.triggerShockwave, triggerIronShockwave: X.triggerIronShockwave, startTurn: T.startTurn, predictTurn: T.predictTurn,
    STANDARD_WORLD, forWorld
  });
}
const worlds = new Map();
function forWorld(spec) {
  if (!spec || typeof spec !== 'object' || !WORLD_KEYS.every(k => k in spec) ||
      Object.keys(spec).some(key => key !== 'tuning' && !WORLD_KEYS.includes(key)) ||
      !Array.isArray(spec.goals) || spec.goals.length !== 2) throw new Error('Invalid physics world.');
  const key = worldKey(spec);
  let physics = worlds.get(key);
  if (!physics) {
    physics = build({ ...spec, goals: spec.goals.map(g => ({ width: g.width, offset: g.offset, depth: g.depth, crease: g.crease })) });
    if (worlds.size >= 64) worlds.delete(worlds.keys().next().value);
    worlds.set(key, physics);
  }
  return physics;
}
const api = forWorld(STANDARD_WORLD);

if (typeof globalThis !== 'undefined') globalThis.ububallPhysics = api;
if (typeof module === 'object' && module.exports) module.exports = api;
