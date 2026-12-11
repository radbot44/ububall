'use strict';
// Checks that every tour drill's demonstration still passes its own success check, and every figure panel
// that claims an outcome (`expect`) still has it, under the current physics, so a physics or rules change cannot quietly leave the tour teaching a move that no longer works.
// Run with `npm run check:tour`. See docs/tutorial.md.
const sim = require('../web/ububall-tour-sim.js');
const lessons = require('../web/ububall-tour-lessons.js');

let failed = 0, checked = 0;
for (const chapter of lessons.chapters) {
  for (const step of chapter.steps || []) {
    // A figure panel with `expect` claims an outcome: 'goal' / 'no-goal', or an object with any of: goal (bool),
    // contacts (the order the ball's first touches must start with: skater indexes, 'post', 'wall', 'net'),
    // spinStrike (bool), rim (bool: skater 0 rode a corner), ballSpeed ([min, max] top ball speed), checks (success
    // check names that must pass with skater 0 as you; '!name' must fail), ballSpin ([min, max] top ball spin, rad/s), travel ([min, max] how far right skater 0 got from its start), bankKept ([min, max] share of its speed the ball kept through its first bounce off the boards), ballSide ('left' | 'right': where the
    // ball ended relative to skater 0's launch direction), endSpeed ([min, max] skater 0's speed when the turn ended).
    // A panel or figure `lead` plays first, as in a drill; then everything is judged on your turn only.
    for (const [k, panel] of (step.figure?.panels || []).entries()) {
      if (!panel.expect) continue;
      checked++;
      const { result, bodies } = sim.run({ rink: panel.rink || step.figure.rink, bodies: panel.bodies, plans: panel.plans, supers: panel.supers ?? step.figure.supers, stats: panel.stats ?? step.figure.stats, lead: panel.lead ?? step.figure.lead });
      const you = bodies[0], ball = bodies.at(-1), heading = panel.plans[0]?.angle || 0;
      const side = Math.cos(heading) * (ball.y - you.y) - Math.sin(heading) * (ball.x - you.x) > 0 ? 'right' : 'left';
      const want = typeof panel.expect === 'string' ? { goal: panel.expect === 'goal' } : panel.expect;
      const touches = result.contacts.map(c => c.what), speed = Math.round(result.maxBallSpeed);
      const ok = (want.goal === undefined || (result.goal === 0) === want.goal) &&
        (want.contacts || []).every((c, i) => touches[i] === c) &&
        (want.spinStrike === undefined || (result.spinStrikes > 0) === want.spinStrike) &&
        (want.rim === undefined || result.rims.includes(0) === want.rim) &&
        (!want.ballSpeed || (speed >= want.ballSpeed[0] && speed <= want.ballSpeed[1])) &&
        (!want.ballSide || side === want.ballSide) &&
        (!want.bankKept || (result.bankKept != null && result.bankKept >= want.bankKept[0] && result.bankKept <= want.bankKept[1])) &&
        (!want.travel || (result.farX[0] - panel.bodies[0].x >= want.travel[0] && result.farX[0] - panel.bodies[0].x <= want.travel[1])) &&
        (!want.endSpeed || (result.endSpeed[0] >= want.endSpeed[0] && result.endSpeed[0] <= want.endSpeed[1])) &&
        (!want.ballSpin || (result.maxBallSpin >= want.ballSpin[0] && result.maxBallSpin <= want.ballSpin[1])) &&
        (want.checks || []).every(c => sim.passes({ success: c.replace(/^!/, '') }, { ...result, plans: panel.plans, you: [0] }) !== c.startsWith('!'));
      if (!ok) failed++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${(step.id + ' fig ' + (k + 1)).padEnd(24)} expects ${JSON.stringify(want)}; got goal ${result.goal}, touches ${touches.join(' > ') || 'none'}, ball ${speed}/s, you end at ${Math.round(result.endSpeed[0] ?? 0)}/s, spin ${result.maxBallSpin.toFixed(1)}, bank kept ${result.bankKept == null ? '-' : result.bankKept.toFixed(2)}, spin strikes ${result.spinStrikes}, rims ${result.rims.join(',') || 'none'}, moves ${result.moves.map(m => m.what + m.who).join(',') || 'none'}`);
    }
    if (step.kind !== 'drill') continue;
    checked++;
    let ok = false, note = '';
    try {
      const result = sim.demoResult(step);
      ok = sim.passes(step, result);
      note = `goal ${result.goal}, ${result.ticks} ticks, touches ${result.contacts.map(c => c.what).join(' > ') || 'none'}`;
    } catch (error) { note = error.message; }
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${step.id.padEnd(24)} ${note}`);
  }
}
console.log(`${checked - failed}/${checked} drill demonstrations and figure claims pass.`);
if (failed) process.exitCode = 1;
