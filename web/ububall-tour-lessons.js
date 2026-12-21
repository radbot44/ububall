'use strict';
/* The tour's words and staged positions. Edit freely: the engine (ububall-tour.js) only runs what is here.
   After changing a drill's position or demo plan, run `npm run check:tour` to confirm the demonstration
   still does what the lesson says. Format and workflow: docs/tutorial.md.

   Positions are rink coordinates for the lesson's rink (small rink: x 60–720, y 60–420, goals at each end
   between y 185 and 295; Saffron, yours, attacks the right-hand goal). Bodies are listed left team first,
   then right team, then the ball last. Angles are radians (0 points right, positive turns clockwise/down);
   power 0–1; spin -1–1. */
(root => {
  const SMALL_1V1 = { mode: 'classic', left: 1, right: 1, size: 'small' };
  const POWER_LANES = { mode: 'classic', left: 3, right: 1, size: 'standard' };
  const GUARD_RINK = { mode: 'classic', left: 1, right: 1, size: 'standard' };
  const SPIN_RINK = { mode: 'classic', left: 1, right: 1, size: 'standard' };
  const STRIKE_RINK = { mode: 'classic', left: 1, right: 1, size: 'standard' };
  // Strikes: Spin strike. Ubu touching the ball; the goalie shades high. From touching range a Spin strike needs
  // about half spin (40% never, 60% always); aiming 4–16° right with 60%+ clockwise scores at every power.
  const spinStrikeBall = { x: 640, y: 300 }, spinStrikeGoalie = { x: 900, y: 255 }, spinStrikeAim = 10 * Math.PI / 180;
  // Strikes: rim-around drill. Starting off the boards, a straight line at the corner is too steep. Riding the
  // corner and reaching the ball needs 75%+ power and aim ~11–15° with no spin, ~9–11° with 30% clockwise,
  // ~5–8° with 50%; 80% spin or more never rides it.
  const rimYou = { x: 600, y: 460 }, rimBall = { x: 912, y: 250 };
  const spinStrikeYouOf = aim => ({ x: spinStrikeBall.x - Math.cos(aim) * 44, y: spinStrikeBall.y - Math.sin(aim) * 44 });
  // Spin: curve around a defender. A straight shot always hits it; aiming ~15° right with clockwise spin scores.
  const aroundBall = { x: 520, y: 300 }, aroundBlocker = { x: 760, y: 300 }, aroundAim = 16 * Math.PI / 180;
  const aroundYou = { x: aroundBall.x - Math.cos(aroundAim) * 55, y: aroundBall.y - Math.sin(aroundAim) * 55 };
  // Spin: bank shot. The straight lane is blocked; aiming 41–47° into the near boards scores at any power.
  const bankBall = { x: 600, y: 420 }, bankBlocker = { x: 770, y: 370 }, bankAim = 44 * Math.PI / 180;
  const bankYou = { x: bankBall.x - Math.cos(bankAim) * 55, y: bankBall.y - Math.sin(bankAim) * 55 };
  // Spin: post English. A long shot clipping the bottom post at the same spot both times (measured contact normal
  // within 0.03 rad): a clockwise ubu (ball spinning counterclockwise) goes straight in, a counterclockwise one kicks
  // out to the boards. Knife-edge aims: npm run check:tour checks the contacts as well as the result.
  const postBall = { x: 640, y: 430 }, postToPost = Math.atan2(370 - 430, 940 - 640);
  const postInAim = postToPost + 3.5 * Math.PI / 180, postOutAim = postToPost - 9.35 * Math.PI / 180;
  const postYouOf = aim => ({ x: postBall.x - Math.cos(aim) * 55, y: postBall.y - Math.sin(aim) * 55 });
  const toward = (from, to) => Math.atan2(to.y - from.y, to.x - from.x);

  // Ball control. Every drill is 1v1 with the opponent out of the way: ball control only works on a ball no
  // opponent is near. Measured windows (npm run check:tour keeps the demos and figures honest):
  const CONTROL_RINK = { mode: 'classic', left: 1, right: 1, size: 'standard' };
  const controlFar = { x: 900, y: 90 };
  // Soft touch: ball 40 units ahead. Kept at 20–35% power within ±10° of straight (40%: ±5°); 50%+ is a shot.
  const softYou = { x: 400, y: 300 }, softBall = { x: 483, y: 300 };
  // Pocket turn: ball touching behind you. Under 50% power with up to half spin it rolls round to your front
  // at almost any aim; 60% leaves it behind.
  const pocketYou = { x: 400, y: 300 }, pocketBall = { x: 355, y: 300 };
  // Wrist Snap: ball touching 45° off your aim. Aiming straight (−10° to +5°) at 50%+ power snaps it in.
  // The snap works with the ball up to ~55° off your aim (50° snaps, 65° doesn't); at 75°+ you leave it.
  const wristYou = { x: 700, y: 300 }, wristGoalie = { x: 905, y: 250 };
  const wristBallAt = deg => ({ x: wristYou.x + Math.cos(deg * Math.PI / 180) * 44, y: wristYou.y + Math.sin(deg * Math.PI / 180) * 44 });
  // Cradle Cut: ball off your right flank. 30–40% power, 40–100% clockwise, aim −10° to +5°; no spin loses it.
  const cradleYou = { x: 400, y: 300 }, cradleBall = { x: 520, y: 335 };

  // Passing. Bodies: you, your teammate, the goalie, the ball (2v1), or you, opponent, ball (1v1).
  const PASS_RINK = { mode: 'classic', left: 2, right: 1, size: 'standard' };
  const PASS_SOLO_RINK = { mode: 'classic', left: 1, right: 1, size: 'standard' };
  // One-timer: the teammate passes straight down across the slot at 60%; you drive in from (640,330). Snap and score
  // at 75–85% power aimed −10° to +15°; 70% meets it late and snaps it into the boards. The one-timer leaves at
  // ~1110/s against ~770/s for the same 80% launch into a ball sitting still at the meeting spot.
  const oneYou = { x: 640, y: 330 }, oneMate = { x: 790, y: 110 }, oneBall = { x: 790, y: 155 }, oneGoalie = { x: 905, y: 255 };
  const onePass = { angle: Math.PI / 2, power: .6 };
  // Drop pass: you stand in front of the ball, your teammate shoots through it at 70%. Skating out of the lane
  // 30°–105° either side at 50%+ (60%+ downward) lets it in untouched; standing still blocks it, going straight at
  // the goal or back toward your teammate gets in the way, and under 50% you carry the ball off (Pocket Orbit).
  const dropBall = { x: 640, y: 300 }, dropYou = { x: 685, y: 300 }, dropGoalie = { x: 905, y: 255 };
  const dropShot = toward(dropBall, { x: 940, y: 335 });
  const dropMate = { x: dropBall.x - Math.cos(dropShot) * 80, y: dropBall.y - Math.sin(dropShot) * 80 };
  // Wall give-and-go: ball near the top boards just ahead of you. Any launch of 50%+ within ±20° of the ball banks
  // it and meets the rebound (Snap); where the rebound goes is a scramble (about 1 in 5 score).
  const gagYou = { x: 800, y: 190 }, gagBall = { x: 800 + Math.cos(-75 * Math.PI / 180) * 63, y: 190 + Math.sin(-75 * Math.PI / 180) * 63 };
  const gagAim = toward(gagYou, gagBall), gagFar = { x: 300, y: 450 };

  // Fire. Measured with neutral ubus (npm run check:tour keeps the demos and figures honest).
  const FIRE_RINK = { mode: 'classic', left: 1, right: 1, size: 'standard' };
  const FIRE_TEAM_RINK = { mode: 'classic', left: 2, right: 1, size: 'standard' };
  // Lighting: from two ball-widths back it takes ~890/s off one hit: 90%+ within ±5° of square, 100% within ±10°
  // (88% only dead square). Touching the ball (point-blank) lights it from 70%.
  const lightBall = { x: 520, y: 300 }, lightYou = { x: 417, y: 300 }, fireFar = { x: 300, y: 90 };
  // Meteor Bank: through its first bounce off the boards a burning ball keeps 99% of its speed, an unlit one 77%.
  // Staged for a −55° bank off the top boards (keys reach it): burning bank goals from about −59° to −53° at 90%+
  // (one hole near −57°). A goalie sliding across made it a knife-edge (and a fireball that touches the goalie
  // overpowers them, which confused the cause), so there is none.
  const meteorBall = { x: 550, y: 430 }, meteorAim = -55 * Math.PI / 180;
  const meteorYou = { x: meteorBall.x - Math.cos(meteorAim) * 103, y: meteorBall.y - Math.sin(meteorAim) * 103 };
  // Fireball spin: a graze spins the ball in proportion to its speed (950/s ≈ 21 rad/s, 600/s ≈ 13), and a burning ball
  // curls a third harder on the same spin (0.08 vs 0.06), so a grazed fireball bends ~37° in 0.4 s against ~16° for an
  // ordinary 600/s shot. Drill (owner v2: defenders in the way, farther from the goal): your teammate's fireball heads
  // straight into a defender; brushing it early from below at 20% power, aimed −20° to +30° off straight at its path,
  // arcs it over both defenders into the net (15% and 25% mostly miss). With the spin removed after the touch, the
  // same play goes into the top boards and back into the defender. The touch takes ~20% off its speed (1177 → 924).
  const curlBall = { x: 220, y: 300 }, curlMate = { x: 176, y: 300 }, curlShot = { angle: 0, power: .9 };
  const curlYou = { x: 320, y: 350 }, curlAim = -Math.PI / 2, curlBlock = { x: 780, y: 300 }, curlBlock2 = { x: 690, y: 235 };
  const CURL_RINK = { mode: 'classic', left: 2, right: 2, size: 'standard' };

  // Defense. Measured with neutral ubus.
  const DEF_RINK = { mode: 'classic', left: 1, right: 1, size: 'standard' };
  const DEF_TEAM_RINK = { mode: 'classic', left: 2, right: 1, size: 'standard' };
  // Iron Save: the attacker fires from point-blank at 75% (lit on the way, ~1000/s). Guarding square in its path
  // (your ubu at y 300–325) Iron Saves; at y 330+ even a guard is overpowered (330–335 deflects it, 340 concedes).
  // Unguarded, the fireball overpowers (plows) and dazes the ubu. Stronger shots (90% point-blank) beat a square guard.
  const ironYou = { x: 150, y: 300 }, ironShooter = { x: 760, y: 300 }, ironBall = { x: 715, y: 300 };
  const ironShot = { angle: Math.PI, power: .75 };
  // Friendly trap: your teammate's 60% pass reaches you; guarding stops it ~18 away (Iron contact), unguarded it shoves
  // you ~300 down the rink with it, to the end boards. Softer passes (45% and under) stop short of you anyway.
  const trapYou = { x: 650, y: 300 }, trapMate = { x: 300, y: 300 }, trapBall = { x: 345, y: 300 }, trapFar = { x: 900, y: 90 };
  const trapPass = { angle: 0, power: .6 };
  // Check: their attacker drives at the ball to shoot (scores if left alone). From (520,420) a check stops it: aimed
  // −70° at 60%+, −60° at 70–90%, −80° at 50%. Full power square: daze 0.20 (next launch ~8% weaker); a glancing
  // check (−60° at 80%) spins them (−10 rad/s) with little daze.
  const checkYou = { x: 520, y: 420 }, checkAttacker = { x: 760, y: 180 }, checkBall = { x: 330, y: 270 };
  const checkRun = { angle: toward(checkAttacker, checkBall), power: .7 };
  // Drafting (card): 45% alone travels ~350; close behind a teammate launched the same way (gap 40) ~390, about 10%
  // farther. Too small and bumpy to make a fair drill.
  const draftYou = { x: 120, y: 300 }, draftMate = { x: 210, y: 300 }, draftFar = { x: 900, y: 500 }, draftBall = { x: 120, y: 480 };

  // Supers. Custom rules: the standard game with stats equalized (as in Classic) but supers on, every meter full.
  // A lesson's `supers` equips skaters ({ skaterIndex: superId }: 0 Stalwart, 1 Knockout, 2 Sticky, 3 Cannonball,
  // 4 Magnet, 5 Colossus, 6 Shockwave, 7 Ghost); everyone else has none.
  const SUPER_SETTINGS = { stats: { mode: 'equal' }, supers: { meter: { starting: 100 } } };
  const SUPER_RINK = { mode: 'standard', left: 1, right: 1, size: 'standard', settings: SUPER_SETTINGS };
  const SUPER_TEAM_RINK = { mode: 'standard', left: 2, right: 1, size: 'standard', settings: SUPER_SETTINGS };
  const SUPER_WALL_RINK = { mode: 'standard', left: 1, right: 2, size: 'standard', settings: SUPER_SETTINGS };
  const STALWART = 0, KNOCKOUT = 1, STICKY = 2, CANNONBALL = 3, MAGNET = 4, COLOSSUS = 5, SHOCKWAVE = 6, GHOST = 7;
  // Arming: a 60% shot from two ball-widths back. Armed Cannonball: ~1170/s and lit at once; unarmed ~590, unlit.
  const armYou = { x: 417, y: 300 }, armBall = { x: 520, y: 300 }, armFar = { x: 900, y: 90 };
  // Magnet: your teammate's 45% pass runs along y 160. From anywhere 70–120 below it (x 560–640), armed Magnet
  // pulls it into you; unarmed it goes by untouched. Skating in while armed is scattered (no fair window).
  const magnetYou = { x: 640, y: 260 }, magnetMate = { x: 300, y: 160 }, magnetBall = { x: 345, y: 160 }, magnetFar = { x: 900, y: 500 };
  const magnetPass = { angle: 0, power: .45 };
  // Ghost: two defenders wall off the ball. Armed, you reach it within 5° of straight at 50%+ (and score dead straight
  // at 80%+); unarmed you bounce off the wall and never touch it.
  const ghostYou = { x: 300, y: 300 }, ghostWall = [{ x: 420, y: 278 }, { x: 420, y: 322 }], ghostBall = { x: 620, y: 300 };
  // Stalwart: a 90% point-blank fireball (beats even a square Guard). From y 335 Guard alone concedes; with Stalwart
  // armed (staying put, guarding too, or moving) it never goes in. Stalwart and Guard together stop it dead.
  const stalYou = { x: 150, y: 335 }, stalShooter = { x: 760, y: 300 }, stalBall = { x: 715, y: 300 };
  const stalShot = { angle: Math.PI, power: .9 };

  // Fouls. A lesson's `fouls` starts it with a warning already given (merged over ububallMatch.newFouls()), and the
  // end of the turn calls fouls as a match does: cards, a corner reset. Measured with neutral ubus.
  const FOUL_RINK = { mode: 'classic', left: 2, right: 1, size: 'standard' };
  // Goal camping: two of yours in your crease, no opponent in your end (one allowed). You plan both. Staying put
  // cards both; moving either one out of the crease clears it (any launch out, even a short one).
  const campYou = { x: 105, y: 265 }, campMate = { x: 105, y: 335 }, campFar = { x: 640, y: 300 }, campBall = { x: 330, y: 220 };
  // Corner stalling: the ball has ended two turns in their top corner, and you're the only one in it, so you'd be
  // carded. Passing it out front toward your teammate (120°–150° at 40%+) clears it; most directions at 40%+ do.
  const stallYou = { x: 890, y: 110 }, stallMate = { x: 690, y: 300 }, stallFar = { x: 790, y: 110 }, stallBall = { x: 851, y: 149 };
  // Yellow cards: the camping drill after a card. Your teammate sits out at its kickoff spot (no x, y given).
  const cardMate = { carded: true };

  // The rest of ububall: Pulse. Equal stats, no supers, one-second turns. A lesson's `lead` (a scripted turn played
  // first) sets the play moving; the lesson freezes when that second is up, still moving, as a Pulse match does.
  const PULSE_RINK = { mode: 'classic-pulse', left: 1, right: 1, size: 'standard' };
  const PULSE_TEAM_RINK = { mode: 'classic-pulse', left: 2, right: 1, size: 'standard' };
  // Steer (kept in the top half, clear of the open card): after a 75% launch along the top you freeze at (615,140)
  // sliding right (390/s), the ball down ahead at (760,310). Aimed straight at it (50°, give or take 10°) at 40%+
  // you reach it within the second; coasting slides you past (still moving 155/s at the end); a 5% launch stops
  // you dead within a quarter second.
  const steerYou = { x: 150, y: 140 }, steerFar = { x: 880, y: 510 }, steerBall = { x: 760, y: 310 };
  const steerLead = { plans: { 0: { angle: 0, power: .75 } } };
  // Carry-over (top half): your teammate's 55% pass from the far left, aimed wide of the goal, freezes at (758,236)
  // still flying (~580/s). From (860,120) you Snap it aimed 70° to 125° at 30%+; a goal off it is a narrow band
  // (100° at 40% scores). Coasting, it misses wide.
  const carryYou = { x: 860, y: 120 }, carryMate = { x: 100, y: 460 }, carryFar = { x: 880, y: 500 }, carryBall = { x: 142, y: 446 };
  const carryLead = { plans: { 1: { angle: -.328, power: .55 } } };

  // Blitz: five seconds to plan (the lesson holds the clock until your attempt starts). The goalie sits high, so a
  // shot from (560,300) aimed at the open lower half (0° to 6°) at 40%+ scores.
  const BLITZ_RINK = { mode: 'classic-blitz', left: 1, right: 1, size: 'standard' };
  const blitzYou = { x: 560, y: 300 }, blitzGoalie = { x: 900, y: 255 }, blitzBall = { x: 615, y: 300 };
  // Standard vs Classic: the same 60% shot from two ball-widths back. Classic (every ubu neutral): ~590 and in. In
  // Standard the shooter's own stats count: Impulse 255 (quickest launch) ~760, Impulse 0 ~350 and stops short.
  const STANDARD_RINK = { mode: 'standard', left: 1, right: 1, size: 'standard' };
  const statShot = [{ x: 417, y: 300 }, { x: 900, y: 90 }, { x: 520, y: 300 }];

  // Basics: how a turn works. You push the ball up-ice; the opponent cuts across and knocks it away.
  const turnBodies = [{ x: 300, y: 260 }, { x: 600, y: 150 }, { x: 370, y: 250 }];
  const turnPlans = [{ angle: toward(turnBodies[0], turnBodies[2]), power: .4 }, { angle: toward(turnBodies[1], { x: 540, y: 250 }), power: .35 }];
  // Basics: aim and power. Your ubu lines up behind the ball on its line to the goal.
  const aimBall = { x: 520, y: 300 }, aimGoal = { x: 720, y: 240 }, aimLine = toward(aimBall, aimGoal);
  const aimYou = { x: aimBall.x - Math.cos(aimLine) * 55, y: aimBall.y - Math.sin(aimLine) * 55 };
  // Basics: everyone moves at once. The goalie dives up as you shoot.
  const diveYou = { x: 505, y: 240 }, diveBall = { x: 560, y: 240 }, diveGoalie = { x: 690, y: 240 };
  const goalieDive = { angle: -Math.PI / 2, power: .55 };
  // Basics: guard. The attacker drives the ball at your goal.
  const guardYou = { x: 120, y: 240 }, guardAttacker = { x: 300, y: 240 }, guardBall = { x: 200, y: 240 };

  const lessons = {
    // The first time the whole tour is finished: its end card, which sends you to the Mint for its Bonus Pack.
    // The words depend on the pack: ready to open, waiting for you to sign in, or opened already by this account.
    completeTitle: 'Tour complete',
    completeText: {
      ready: 'You’ve finished every chapter. Your free Bonus Pack is waiting on the Mint.',
      guest: 'You’ve finished every chapter. Sign in on the Mint to open your free Bonus Pack.',
      opened: 'You’ve finished every chapter. This account has already opened its tour Bonus Pack.'
    },
    chapters: [
      {
        id: 'basics', title: 'The basics', blurb: 'Aim, launch, guard.',
        doneTitle: 'Basics done', doneText: 'You know enough to play. The next chapters are where the tricks are.',
        steps: [
          {
            id: 'basics-turn', kind: 'card', title: 'How a turn works',
            text: 'Everyone plans a move in secret. Then every ubu on the rink launches at the same moment, and play runs until the rink settles. Then you plan again from wherever everything stopped.',
            rink: SMALL_1V1,
            bodies: turnBodies,
            figure: {
              rink: SMALL_1V1,
              view: { x: 230, y: 100, w: 460, h: 290 },
              panels: [1, 2, 3].map(n => ({
                caption: ['1 · Both sides plan', '2 · Everyone launches at once', '3 · It settles. Plan again.'][n - 1],
                show: n === 1 ? 'start' : n === 3 ? 'end' : 'play', moves: n === 3,
                bodies: turnBodies,
                plans: turnPlans
              }))
            }
          },
          {
            id: 'basics-aim', kind: 'drill', title: 'Aim and power',
            text: 'Drag from your ubu toward where you want it to go. The longer the arrow, the harder it launches. Put the ball in the net.',
            prompt: 'Drag from your ubu through the ball, toward the goal. Then press [[launch]].',
            hint: 'Start the drag on your ubu and pull toward the goal, through the ball. About half power is plenty.',
            win: 'Goal. That’s the whole game, really. The rest is doing it while they try to stop you.',
            miss: 'Not quite. Try again.',
            rink: SMALL_1V1,
            bodies: [aimYou, { x: 680, y: 100 }, aimBall],
            you: [0],
            demo: [{ angle: aimLine, power: .6 }],
            success: 'goal',
            figure: {
              rink: POWER_LANES,
              caption: 'A little more drag goes a lot farther.',
              view: { x: 40, y: 110, w: 920, h: 380 },
              panels: [{
                bodies: [{ x: 150, y: 160 }, { x: 150, y: 300 }, { x: 150, y: 440 }, { x: 880, y: 90 }, { x: 890, y: 520 }],
                plans: [{ angle: 0, power: .25 }, { angle: 0, power: .4 }, { angle: 0, power: .6 }],
                labels: [{ x: 92, y: 160, text: '25%' }, { x: 92, y: 300, text: '40%' }, { x: 92, y: 440, text: '60%' }],
                moves: true
              }]
            }
          },
          {
            id: 'basics-together', kind: 'drill', title: 'They move too',
            text: 'You never see the other side’s plan. Their ubus launch the same moment yours do, so aim for where they’ll be, not where they are. This goalie is about to dive.',
            prompt: 'Score past the goalie.',
            hint: 'The goalie dives toward the top. Aim for the bottom half of the net.',
            win: 'Goal. Reading the other side’s move is most of ububall.',
            miss: 'Saved. Watch where the goalie goes, then try again.',
            rink: SMALL_1V1,
            bodies: [diveYou, diveGoalie, diveBall],
            you: [0],
            demo: [{ angle: toward(diveYou, { x: 720, y: 260 }), power: .75 }],
            plans: { 1: goalieDive },
            success: 'goal',
            figure: {
              rink: SMALL_1V1,
              view: { x: 440, y: 120, w: 330, h: 240 },
              panels: [
                { caption: 'What you see', show: 'start', arrows: [0], bodies: [diveYou, diveGoalie, diveBall], plans: [{ angle: toward(diveYou, { x: 720, y: 240 }), power: .75 }, goalieDive] },
                { caption: 'What happens', moves: true, bodies: [diveYou, diveGoalie, diveBall], plans: [{ angle: toward(diveYou, { x: 720, y: 240 }), power: .75 }, goalieDive] }
              ]
            }
          },
          {
            id: 'basics-guard', kind: 'drill', title: 'Guard',
            text: 'Tap the selected ubu (the one with the ring) to Guard instead of launching. A guarding ubu brakes and braces: when it gets hit, it’s knocked back about half as far and bounces less. Guard your goalie before the attacker gets there.',
            prompt: 'Tap your ubu to Guard, then press [[launch]].',
            hint: 'Your ubu is already selected, so one tap guards it (or press [[guard]] in the controls). A shield appears around it. Tapping again takes the guard off.',
            win: 'Held. Guard is your answer whenever you don’t want to move, and don’t want to be moved far.',
            miss: 'Guard first, then launch. Tap your ubu once and look for the shield.',
            rink: SMALL_1V1,
            bodies: [guardYou, guardAttacker, guardBall],
            you: [0],
            demo: [{ guard: true }],
            plans: { 1: { angle: Math.PI, power: 1 } },
            success: ['guarded', 'no-goal-against'],
            figure: {
              rink: GUARD_RINK, layout: 'stack', moves: true,
              view: { x: 40, y: 240, w: 720, h: 120 },
              panels: [false, true].map(guard => ({
                caption: guard ? 'Guarding: knocked back half as far' : 'Not guarding: knocked back',
                bodies: [{ x: 500, y: 300 }, { x: 700, y: 300 }, { x: 890, y: 520 }],
                plans: [guard ? { guard: true } : null, { angle: Math.PI, power: .6 }]
              }))
            }
          }
        ]
      },
      // Planned chapters (see personal/tour/README.md and docs/tutorial.md). They show as "Soon" until they have steps.
      {
        id: 'spin', title: 'Spin', blurb: 'Curve shots, banks and post English.',
        doneTitle: 'Spin done', doneText: 'Curves, banks and the odd post. Next up: hitting the ball harder.',
        steps: [
          {
            id: 'spin-curve', kind: 'card', title: 'Spin bends your ubu',
            text: 'Add spin and your ubu curves as it slides: clockwise curves it to its right, counterclockwise to its left. The more spin, the tighter the curve. Set spin with the [[spin]] knob or the slider beside your ubu.',
            rink: SPIN_RINK,
            bodies: [{ x: 150, y: 300 }, { x: 900, y: 90 }, { x: 900, y: 520 }],
            figure: {
              rink: SPIN_RINK, moves: true,
              view: { x: 110, y: 230, w: 700, h: 320 },
              panels: [0, .5, 1].map(spin => ({
                caption: spin ? `${spin * 100}% clockwise` : 'No spin',
                bodies: [{ x: 150, y: 300 }, { x: 900, y: 90 }, { x: 900, y: 520 }],
                plans: [{ angle: 0, power: .6, spin }]
              }))
            }
          },
          {
            id: 'spin-gears', kind: 'card', title: 'The ball curves the other way',
            text: 'When a spinning ubu strikes the ball, the ball spins the opposite way, like two gears meshing, and curves the opposite way too. A clockwise ubu hooks the ball to the left.',
            rink: SPIN_RINK,
            bodies: [{ x: 445, y: 300 }, { x: 900, y: 90 }, { x: 500, y: 300 }],
            figure: {
              rink: SPIN_RINK, moves: true,
              panels: [1, -1].map(spin => ({
                caption: spin > 0 ? 'Clockwise ubu: the ball hooks left' : 'Counterclockwise ubu: the ball hooks right',
                bodies: [{ x: 445, y: 300 }, { x: 900, y: 90 }, { x: 500, y: 300 }],
                plans: [{ angle: 0, power: .55, spin }]
              }))
            }
          },
          {
            id: 'spin-around', kind: 'drill', title: 'Curve it around',
            text: 'A defender is standing in your shooting lane, and a straight shot won’t get past. Aim to the right of it (as your ubu sees it), add clockwise spin, and the ball hooks back left into the net.',
            prompt: 'Aim right of the defender, add clockwise spin, then press [[launch]].',
            hint: 'Aim about 15° right of the defender and turn spin up to full clockwise. Not enough spin and it misses wide; too little angle and it hits the defender.',
            win: 'Around it. Spin turns a blocked lane into an open one.',
            miss: 'Blocked or wide. Adjust the angle or the spin and try again.',
            rink: SPIN_RINK,
            bodies: [aroundYou, aroundBlocker, aroundBall],
            you: [0],
            demo: [{ angle: aroundAim, power: .7, spin: 1 }],
            success: 'goal'
          },
          {
            id: 'spin-bank', kind: 'drill', title: 'Bank it',
            text: 'No way through? Go off the boards. The ball bounces off the boards like light off a mirror, only a little flatter, so aim at a spot on the boards that angles into the net. The boards also take away half the ball’s spin.',
            prompt: 'Bank the ball off the boards into the net.',
            hint: 'Aim at the boards a little past halfway between the ball and the goal, about 45° from straight across. No spin needed.',
            win: 'Off the boards and in. The boards are a teammate who never misses a pass.',
            miss: 'Not quite. It has to come off the boards. Move your aim along them and try again.',
            rink: SPIN_RINK,
            bodies: [bankYou, bankBlocker, bankBall],
            you: [0],
            demo: [{ angle: bankAim, power: .75 }],
            success: 'banked'
          },
          {
            id: 'spin-post', kind: 'card', title: 'Post English',
            text: 'The posts grip a spinning ball, so two shots that clip a post in the same spot can end differently. Spin that rolls the ball toward the net pulls it in; spin the other way kicks it out. Remember the ball spins opposite to your ubu. It decides maybe one close shot in ten, so treat it as a bonus, not a plan.',
            rink: SPIN_RINK,
            bodies: [postYouOf(postInAim), { x: 900, y: 120 }, postBall],
            figure: {
              rink: SPIN_RINK, moves: true,
              view: { x: 560, y: 250, w: 440, h: 270 },
              panels: [[1, postInAim, true], [-1, postOutAim, false]].map(([spin, aim, goal]) => ({
                caption: spin > 0 ? 'Clockwise ubu: in off the post' : 'Counterclockwise ubu: same spot, kicked out',
                expect: { goal, contacts: [0, 'post'] },
                bodies: [postYouOf(aim), { x: 900, y: 120 }, postBall],
                plans: [{ angle: aim, power: .55, spin }]
              }))
            }
          }
        ]
      },
      {
        id: 'strikes', title: 'Strikes', blurb: 'Point-blank strikes, Spin strikes and rim-arounds.',
        doneTitle: 'Strikes done', doneText: 'Get close, add spin, ride the corners. Next: keeping the ball on your stick.',
        steps: [
          {
            id: 'strike-point-blank', kind: 'card', title: 'Point-blank strike',
            text: 'Start a launch right up against the ball and your ubu hits it much harder. The bonus starts within two ball-widths and grows the closer you are. It only counts if the ball is the first thing your ubu touches: clip the boards or another ubu first and the strike is gone. (Under half power, a ubu touching the ball carries it instead. More on that in Ball control.)',
            rink: STRIKE_RINK,
            bodies: [{ x: 256, y: 300 }, { x: 900, y: 90 }, { x: 300, y: 300 }],
            figure: {
              rink: STRIKE_RINK, moves: true, layout: 'stack',
              caption: 'The same 55% launch. From touching range the ball flies about 80% faster.',
              view: { x: 50, y: 240, w: 950, h: 120 },
              panels: [[97, [360, 450]], [256, [680, 780]]].map(([x, speed]) => ({
                caption: x < 200 ? 'From a few ubu-widths back' : 'Touching the ball',
                expect: { goal: true, contacts: [0], ballSpeed: speed },
                bodies: [{ x, y: 300 }, { x: 900, y: 90 }, { x: 300, y: 300 }],
                plans: [{ angle: 0, power: .55 }]
              }))
            }
          },
          {
            id: 'strike-spin', kind: 'drill', title: 'Spin strike',
            text: 'Add spin to a point-blank strike and your ubu twists the ball as it hits it: a Spin strike. The ball takes up to twice the spin and curls hard. It needs at least about half spin, and your ubu has to start right next to the ball.',
            prompt: 'Spin strike it past the goalie: at least half spin, then press [[launch]].',
            hint: 'Your ubu is already touching the ball. Set spin to 60% or more clockwise and aim about 10° to the right of straight; the curl brings it back into the open side.',
            win: 'Spin strike! Close up and twisting is the hardest way to hit the ball.',
            miss: 'No Spin strike, or no goal. Check spin is past halfway and try again.',
            rink: STRIKE_RINK,
            bodies: [spinStrikeYouOf(spinStrikeAim), spinStrikeGoalie, spinStrikeBall],
            you: [0],
            demo: [{ angle: spinStrikeAim, power: .75, spin: 1 }],
            success: ['spin-strike', 'goal'],
            figure: {
              rink: STRIKE_RINK, moves: true,
              view: { x: 520, y: 160, w: 460, h: 280 },
              panels: [[.4, false], [.6, true]].map(([spin, strike]) => ({
                caption: strike ? '60% spin: Spin strike' : '40% spin: a plain strike',
                expect: { spinStrike: strike },
                bodies: [spinStrikeYouOf(spinStrikeAim), spinStrikeGoalie, spinStrikeBall],
                plans: [{ angle: spinStrikeAim, power: .75, spin }]
              }))
            }
          },
          {
            id: 'strike-rim', kind: 'drill', title: 'Rim-around',
            text: 'Skim into a corner along the boards and your ubu rides around the corner glass instead of bouncing off, keeping its spin and its strike for whatever it hits next. A little clockwise spin helps it hug the boards here. Come in too steep, or with too much spin, and it bounces off and the strike is gone.',
            prompt: 'Skim into the corner, ride it up the end boards to the ball, then press [[launch]].',
            hint: 'Aim about 13° toward the boards at 75% power or more. With 30% clockwise spin, aim about 10°. Too much angle or spin and you bounce out.',
            win: 'Round the corner and still going. That’s a rim-around.',
            miss: 'Bounced off, or ran out of steam before the ball. Come in shallower, with a bit more power.',
            rink: STRIKE_RINK,
            bodies: [rimYou, { x: 300, y: 90 }, rimBall],
            you: [0],
            demo: [{ angle: 10 * Math.PI / 180, power: .9, spin: .3 }],
            success: ['rim', 'touched'],
            figure: {
              rink: STRIKE_RINK, moves: true,
              view: { x: 500, y: 60, w: 500, h: 480 },
              panels: [
                { caption: 'Skimming in with a little clockwise spin: around the corner', expect: { rim: true }, bodies: [{ x: 560, y: 505 }, { x: 300, y: 90 }, { x: 200, y: 300 }], plans: [{ angle: 0, power: .8, spin: .3 }] },
                { caption: 'Straight into the corner: bounces out', expect: { rim: false }, bodies: [{ x: 720, y: 360 }, { x: 300, y: 90 }, { x: 200, y: 300 }], plans: [{ angle: 30 * Math.PI / 180, power: .8 }] }
              ]
            }
          }
        ]
      },
      {
        id: 'control', title: 'Ball control', blurb: 'Soft touch, pocket turns, Wrist Snap, Cradle Cut.',
        doneTitle: 'Ball control done', doneText: 'Soft to keep it, hard to snap it. Next: passing.',
        steps: [
          {
            id: 'control-soft', kind: 'drill', title: 'Soft touch',
            text: 'Meet the ball gently and it doesn’t bounce off: your ubu cushions it and pushes it along in front. Under about 40% power the ball stays on your ubu; from half power it’s a shot. Clip it off-centre and it squirts away. All ball control only works when no opponent is near the ball.',
            prompt: 'Push the ball up-ice without losing it: a soft, straight launch.',
            hint: 'Aim straight through the middle of the ball at about 30% power, no spin.',
            win: 'Still on your ubu. That’s a soft touch.',
            miss: 'It got away. Go softer, and hit it square.',
            rink: CONTROL_RINK,
            bodies: [softYou, controlFar, softBall],
            you: [0],
            demo: [{ angle: 0, power: .3 }],
            success: ['soft', 'kept'],
            figure: {
              rink: CONTROL_RINK, moves: true,
              view: { x: 340, y: 180, w: 640, h: 240 },
              panels: [
                { caption: '30%: the ball stays with you', expect: { checks: ['soft', 'kept'] }, bodies: [softYou, controlFar, softBall], plans: [{ angle: 0, power: .3 }] },
                { caption: '70%: it’s a shot', expect: { checks: ['!kept'] }, bodies: [softYou, controlFar, softBall], plans: [{ angle: 0, power: .7 }] }
              ]
            }
          },
          {
            id: 'control-pocket', kind: 'drill', title: 'Pocket turn',
            text: 'When the ball is already touching your ubu, a soft launch (under half power) doesn’t push it: the ball rolls around your ubu to whichever way you head. So you can turn with the ball even when it’s behind you. Spin tucks it onto a hip: clockwise onto your right, counterclockwise onto your left. At half power or more you leave it behind.',
            prompt: 'The ball is behind you. Turn with it toward the goal: a soft launch, under half power.',
            hint: 'Drag toward the goal at about 30–40% power. The ball rolls round to your front by itself.',
            win: 'Turned with it. That’s a pocket orbit.',
            miss: 'Lost it. Keep the power under half.',
            rink: CONTROL_RINK,
            bodies: [pocketYou, controlFar, pocketBall],
            you: [0],
            demo: [{ angle: 0, power: .35 }],
            success: ['pocket', 'kept', 'ball-ahead'],
            figure: {
              rink: CONTROL_RINK, moves: true,
              view: { x: 300, y: 200, w: 340, h: 200 },
              panels: [
                { caption: '35%: round to the front', expect: { checks: ['pocket', 'kept', 'ball-ahead'] }, bodies: [pocketYou, controlFar, pocketBall], plans: [{ angle: 0, power: .35 }] },
                { caption: '35%, half clockwise: on your right hip', expect: { checks: ['pocket', 'kept'], ballSide: 'right' }, bodies: [pocketYou, controlFar, pocketBall], plans: [{ angle: 0, power: .35, spin: .5 }] },
                { caption: '60%: left behind', expect: { checks: ['!pocket', '!kept'] }, bodies: [pocketYou, controlFar, pocketBall], plans: [{ angle: 0, power: .6 }] }
              ]
            }
          },
          {
            id: 'control-wrist', kind: 'drill', title: 'Wrist Snap',
            text: 'With the ball touching your ubu, a hard launch (half power or more) snaps it off along your aim arrow, even when the ball is off to one side. No need to line up behind it: the ball can sit up to about 55° off your aim. Much further round than that and your ubu skates off without it, which leaves the ball for a teammate. That’s a drop pass.',
            prompt: 'The ball is off to your side. Snap it past the goalie: aim at the open net, half power or more.',
            hint: 'Don’t line up behind the ball. Aim straight at the goal, under the goalie, at 60% power or more.',
            win: 'Snapped. Off your side and straight down the arrow.',
            miss: 'No snap, or no goal. Half power or more, aimed at the open net.',
            rink: CONTROL_RINK,
            bodies: [wristYou, wristGoalie, wristBallAt(45)],
            you: [0],
            demo: [{ angle: 0, power: .7 }],
            success: ['wrist', 'goal'],
            figure: {
              rink: CONTROL_RINK, moves: true,
              view: { x: 620, y: 180, w: 380, h: 240 },
              panels: [
                { caption: 'Ball 45° off your aim: snapped down the arrow', expect: { goal: true, checks: ['wrist'] }, bodies: [wristYou, wristGoalie, wristBallAt(45)], plans: [{ angle: 0, power: .7 }] },
                { caption: 'Ball 90° off: left behind (a drop pass)', expect: { goal: false, checks: ['!touched'] }, bodies: [wristYou, wristGoalie, wristBallAt(90)], plans: [{ angle: 0, power: .7 }] }
              ]
            }
          },
          {
            id: 'control-cradle', kind: 'drill', title: 'Cradle Cut',
            text: 'Brush the side of a loose ball while your ubu spins toward that side and it cradles the ball: the ball picks up your spin and you curve off together. Keep it slow; at half power or more it’s an ordinary bounce. With no spin the ball squirts off.',
            prompt: 'The ball is off your right side. Brush it while spinning toward it, and curve away together.',
            hint: 'Aim straight ahead at about 35% power with 60% clockwise spin.',
            win: 'Cradled. You and the ball curved off together.',
            miss: 'It got away. Slower, with clockwise spin, and just brush its side.',
            rink: CONTROL_RINK,
            bodies: [cradleYou, controlFar, cradleBall],
            you: [0],
            demo: [{ angle: 0, power: .35, spin: .6 }],
            success: ['cradle', 'kept'],
            figure: {
              rink: CONTROL_RINK, moves: true,
              view: { x: 340, y: 200, w: 420, h: 260 },
              panels: [
                { caption: '60% clockwise: curved off together', expect: { checks: ['cradle', 'kept'] }, bodies: [cradleYou, controlFar, cradleBall], plans: [{ angle: 0, power: .35, spin: .6 }] },
                { caption: 'No spin: squirts away', expect: { checks: ['!cradle', '!kept'] }, bodies: [cradleYou, controlFar, cradleBall], plans: [{ angle: 0, power: .35 }] }
              ]
            }
          }
        ]
      },
      {
        id: 'passing', title: 'Passing', blurb: 'One-timers, drop passes and the wall give-and-go.',
        doneTitle: 'Passing done', doneText: 'Meet it moving, get out of the way, use the boards. Next: fire.',
        steps: [
          {
            id: 'pass-one-timer', kind: 'drill', title: 'One-timer',
            text: 'Drive into a teammate’s pass while it’s still moving and your ubu Snaps it: the pass’s speed goes into your shot. Here that’s about 45% faster than the same launch into a ball sitting still. Score off it within about a second of the pass and it’s a ONE-TIMER! Everything launches at once, so aim where the ball will be, and use power to time it.',
            prompt: 'Your teammate’s arrow shows their pass across the front of the goal. Meet it on the move and Snap it in.',
            hint: 'Aim straight at the goal at about 80% power. Less and you arrive late; more and you arrive early.',
            win: 'ONE-TIMER! The pass did half the work.',
            miss: 'Missed the timing. Late? Add power. Early? Take some off.',
            rink: PASS_RINK,
            bodies: [oneYou, oneMate, oneGoalie, oneBall],
            you: [0],
            plans: { 1: onePass },
            demo: [{ angle: 0, power: .8 }],
            success: ['snap', 'goal'],
            figure: {
              rink: PASS_RINK, moves: true,
              view: { x: 560, y: 60, w: 400, h: 360 },
              panels: [
                { caption: '80%: one-timer', expect: { goal: true, checks: ['snap'], ballSpeed: [1050, 1170] }, bodies: [oneYou, oneMate, oneGoalie, oneBall], plans: [{ angle: 0, power: .8 }, onePass] },
                { caption: '70%: late, snapped into the boards', expect: { goal: false, checks: ['snap'], contacts: [1, 0, 'wall'] }, bodies: [oneYou, oneMate, oneGoalie, oneBall], plans: [{ angle: 0, power: .7 }, onePass] },
                { caption: 'Same 80% launch, ball sitting still: about 30% slower', expect: { checks: ['!snap'], ballSpeed: [720, 820] }, bodies: [oneYou, { x: 300, y: 100 }, oneGoalie, { x: 790, y: 305 }], plans: [{ angle: toward(oneYou, { x: 790, y: 305 }), power: .8 }] }
              ]
            }
          },
          {
            id: 'pass-drop', kind: 'drill', title: 'Drop pass',
            text: 'A hard launch that heads well away from the ball leaves it where it is (that’s the far side of the Wrist Snap). Use it to leave the ball for a teammate coming through behind you: get out of their lane. Stand still and you block their shot; go soft and you take the ball with you.',
            prompt: 'Your teammate’s arrow shows their shot through the ball behind you. Leave it and clear the lane.',
            hint: 'Skate off to either side, at least half power. Not toward the goal; that’s still their lane.',
            win: 'Dropped and gone. Your teammate had a clear look.',
            miss: 'You were in the way, or took the ball with you. Hard, and off to the side.',
            rink: PASS_RINK,
            bodies: [dropYou, dropMate, dropGoalie, dropBall],
            you: [0],
            plans: { 1: { angle: dropShot, power: .7 } },
            demo: [{ angle: -Math.PI / 2, power: .6 }],
            success: ['goal', 'untouched'],
            figure: {
              rink: PASS_RINK, moves: true,
              view: { x: 480, y: 160, w: 480, h: 280 },
              panels: [
                { caption: 'Off to the side, hard: your teammate scores', expect: { goal: true, checks: ['untouched'] }, bodies: [dropYou, dropMate, dropGoalie, dropBall], plans: [{ angle: -Math.PI / 2, power: .6 }, { angle: dropShot, power: .7 }] },
                { caption: 'Standing still: you block it', expect: { goal: false, contacts: [1, 0] }, bodies: [dropYou, dropMate, dropGoalie, dropBall], plans: [null, { angle: dropShot, power: .7 }] }
              ]
            }
          },
          {
            id: 'pass-give-and-go', kind: 'drill', title: 'Wall give-and-go',
            text: 'No teammate? Pass to the boards. Bank your own hard pass off the boards or a post and skate into the rebound, and your ubu Snaps it like a teammate’s pass. Score off it quickly and it’s a ONE-TIMER! too. The Snap is easy to get; aiming where the rebound goes is not, so it’s a scramble play.',
            prompt: 'Fire the ball into the boards and skate into the rebound.',
            hint: 'Aim at the ball, at least half power. The ball comes back off the boards into your path.',
            win: 'Snapped off your own bank. That’s a wall give-and-go.',
            miss: 'No Snap. Hit it harder, straight at the ball, so it comes back into you.',
            rink: PASS_SOLO_RINK,
            bodies: [gagYou, gagFar, gagBall],
            you: [0],
            demo: [{ angle: gagAim, power: .8 }],
            success: ['snap'],
            figure: {
              rink: PASS_SOLO_RINK, moves: true,
              view: { x: 640, y: 60, w: 320, h: 340 },
              panels: [
                { caption: 'Off the boards, onto your own rebound, in', expect: { goal: true, checks: ['snap'], contacts: [0, 'wall', 0] }, bodies: [gagYou, gagFar, gagBall], plans: [{ angle: gagAim, power: .8 }] }
              ]
            }
          }
        ]
      },
      {
        id: 'fire', title: 'Fire', blurb: 'Lighting the ball, Meteor Banks and fireball spin.',
        doneTitle: 'Fire done', doneText: 'Hit it square to light it, bank it to keep it fast, brush it to bend it. Next: defense.',
        steps: [
          {
            id: 'fire-light', kind: 'drill', title: 'Light it up',
            text: 'Hit the ball hard and it catches fire once it’s been flying fast for a moment. From a couple of ball-widths back that takes about 90% power, hit square; an off-centre hit loses too much pace. Right up against the ball, a point-blank strike lights it from about 70%. While you plan, a flame on the shot preview marks where the ball should catch fire. It burns until it slows right down, and a goal scored while it burns is a FIREBALL!',
            prompt: 'Light the ball: hit it hard and square. The flame on the preview shows where it catches fire.',
            hint: 'Full power, straight through the middle of the ball. No flame on the preview line means it won’t light.',
            win: 'It’s on fire.',
            miss: 'Hot, but not lit. More power, and hit it square.',
            rink: FIRE_RINK,
            bodies: [lightYou, fireFar, lightBall],
            you: [0],
            demo: [{ angle: 0, power: 1 }],
            success: ['fire'],
            figure: {
              rink: FIRE_RINK, moves: true,
              view: { x: 380, y: 200, w: 600, h: 200 },
              panels: [
                { caption: '85%: hot, not lit', expect: { checks: ['!fire'] }, bodies: [lightYou, fireFar, lightBall], plans: [{ angle: 0, power: .85 }] },
                { caption: '100%: on fire', expect: { checks: ['fire'] }, bodies: [lightYou, fireFar, lightBall], plans: [{ angle: 0, power: 1 }] }
              ]
            }
          },
          {
            id: 'fire-meteor', kind: 'drill', title: 'Meteor Bank',
            text: 'A burning ball comes off the boards and posts at full speed: a Meteor Bank. An ordinary ball loses about a quarter of its speed off the boards; a fireball keeps nearly all of it, so a burning bank arrives as hard as it left.',
            prompt: 'Light the ball and bank it off the top boards into the net, still burning.',
            hint: 'Aim at the top boards about halfway to the goal (about 55° up from straight), at 90% power or more.',
            win: 'Meteor Bank! Off the boards and still burning.',
            miss: 'Not a burning bank goal. Hit it harder to light it, and aim at the boards about halfway to the goal.',
            rink: FIRE_RINK,
            bodies: [meteorYou, fireFar, meteorBall],
            you: [0],
            demo: [{ angle: meteorAim, power: .95 }],
            success: ['banked', 'fireball'],
            figure: {
              rink: FIRE_RINK, moves: true,
              view: { x: 440, y: 60, w: 540, h: 480 },
              panels: [
                { caption: '85%: unlit, keeps about three quarters of its speed off the boards', expect: { contacts: [0, 'wall'], bankKept: [.72, .82], checks: ['!fire'] }, bodies: [meteorYou, fireFar, meteorBall], plans: [{ angle: meteorAim, power: .85 }] },
                { caption: '95%: burning, keeps all of it', expect: { goal: true, contacts: [0, 'wall'], bankKept: [.96, 1.01], checks: ['fireball'] }, bodies: [meteorYou, fireFar, meteorBall], plans: [{ angle: meteorAim, power: .95 }] }
              ]
            }
          },
          {
            id: 'fire-curl', kind: 'drill', title: 'Fireball spin',
            text: 'A light graze sets a fireball spinning hard. Any ball spins more the faster it’s going when it’s grazed, fireballs are always fast, and a burning ball curls about a third harder on the same spin. So a soft brush can bend a fireball right around a defender, and it keeps burning.',
            prompt: 'Your teammate’s fireball (their arrow) is heading straight into a defender. Brush it early so it curls around them into the net.',
            hint: 'Only about 20% power, aimed straight at the fireball’s path. Watch the preview line bend.',
            win: 'FIREBALL! Brushed, spun and curled around them.',
            miss: 'No curl around them. Softer: about 20%, straight at its path.',
            rink: CURL_RINK,
            bodies: [curlYou, curlMate, curlBlock, curlBlock2, curlBall],
            you: [0],
            plans: { 1: curlShot },
            demo: [{ angle: curlAim, power: .2 }],
            success: ['touched', 'fireball'],
            figure: {
              rink: FIRE_RINK, moves: true,
              caption: 'The same graze off a still ubu.',
              view: { x: 260, y: 120, w: 560, h: 300 },
              panels: [
                { caption: 'Fireball: spins hard, curls hard', expect: { ballSpin: [18, 25], checks: ['fire'] }, bodies: [{ x: 500, y: 336 }, { x: 150, y: 90 }, { x: 300, y: 300, vx: 950, fire: true, striker: 0 }], plans: [] },
                { caption: 'Slower, unlit shot: about half the spin', expect: { ballSpin: [10, 16], checks: ['!fire'] }, bodies: [{ x: 500, y: 336 }, { x: 150, y: 90 }, { x: 300, y: 300, vx: 600, striker: 0 }], plans: [] }
              ]
            }
          }
        ]
      },
      {
        id: 'defense', title: 'Defense', blurb: 'Iron Saves, traps, checks and drafting.',
        doneTitle: 'Defense done', doneText: 'Square up and guard, trap the hard ones, hit them before they shoot. Next: supers.',
        steps: [
          {
            id: 'def-iron', kind: 'drill', title: 'Iron Save',
            text: 'A guarding ubu squared up in front of a fireball stops it dead: an Iron Save. The fire goes out, the ball drops at its feet, nearby ubus are blown back, and it stays extra solid for the rest of the turn. Without a guard, a fireball just knocks an ubu aside and dazes it. Even a guard gets beaten if the fireball only clips it, so be right in its path.',
            prompt: 'A fireball is coming at your goal, and your ubu is right in its path. Stop it.',
            hint: 'Don’t launch at it. Tap your ubu to Guard, then press [[launch]].',
            win: 'Big save! That’s an Iron Save.',
            miss: 'It got through you. Guard instead of launching.',
            rink: DEF_RINK,
            bodies: [ironYou, ironShooter, ironBall],
            you: [0],
            plans: { 1: ironShot },
            demo: [{ guard: true }],
            success: ['iron-save', 'no-goal-against'],
            figure: {
              rink: DEF_RINK, moves: true,
              view: { x: 40, y: 200, w: 760, h: 200 },
              panels: [
                { caption: 'Guarding, square in its path: Iron Save', expect: { checks: ['iron-save', 'no-goal-against'] }, bodies: [ironYou, ironShooter, ironBall], plans: [{ guard: true }, ironShot] },
                { caption: 'Guarding, a little off its line: knocked aside, goal', expect: { checks: ['plowed', '!no-goal-against'] }, bodies: [{ x: 150, y: 340 }, ironShooter, ironBall], plans: [{ guard: true }, ironShot] }
              ]
            }
          },
          {
            id: 'def-trap', kind: 'drill', title: 'Trap a pass',
            text: 'Guard works on your own team’s passes too. A hard pass from a teammate into a guarding ubu stops dead at its feet: a trap. Unguarded, a hard pass shoves your ubu along with it.',
            prompt: 'Your teammate’s arrow shows a hard pass coming to you. Trap it dead.',
            hint: 'Tap your ubu to Guard, then press [[launch]].',
            win: 'Trap! Dead at your feet.',
            miss: 'Not trapped. Guard, and let the pass come to you.',
            rink: DEF_TEAM_RINK,
            bodies: [trapYou, trapMate, trapFar, trapBall],
            you: [0],
            plans: { 1: trapPass },
            demo: [{ guard: true }],
            success: ['iron', 'kept'],
            figure: {
              rink: DEF_TEAM_RINK, moves: true,
              view: { x: 260, y: 200, w: 700, h: 200 },
              panels: [
                { caption: 'Guarding: trapped dead', expect: { checks: ['iron', 'kept'] }, bodies: [trapYou, trapMate, trapFar, trapBall], plans: [{ guard: true }, trapPass] },
                { caption: 'Not guarding: shoved along with it', expect: { checks: ['!iron'], travel: [200, 330] }, bodies: [trapYou, trapMate, trapFar, trapBall], plans: [null, trapPass] }
              ]
            }
          },
          {
            id: 'def-check', kind: 'drill', title: 'Checks',
            text: 'Skate hard into an opponent to knock them off course before they get to the ball. Hit them squarely at full speed and they’re dazed as well: their next launch is a little weaker. Clip them at an angle and they spin off their line instead.',
            prompt: 'Their attacker is heading for the ball to shoot. Knock them off course first.',
            hint: 'Aim just in front of them, across their path, at 60% power or more.',
            win: 'Checked. They never got there.',
            miss: 'They got to the ball. Aim a little in front of them, and go harder.',
            rink: DEF_RINK,
            bodies: [checkYou, checkAttacker, checkBall],
            you: [0],
            plans: { 1: checkRun },
            demo: [{ angle: -70 * Math.PI / 180, power: .8 }],
            success: ['checked', 'opponent-off-ball', 'no-goal-against'],
            figure: {
              rink: DEF_RINK, moves: true,
              view: { x: 200, y: 60, w: 700, h: 420 },
              panels: [
                { caption: 'Full power, square: knocked away and dazed', expect: { checks: ['checked', 'dazed', 'opponent-off-ball'] }, bodies: [checkYou, checkAttacker, checkBall], plans: [{ angle: -70 * Math.PI / 180, power: 1 }, checkRun] },
                { caption: 'At an angle: spun off their line', expect: { checks: ['checked', '!dazed', 'opponent-off-ball'] }, bodies: [checkYou, checkAttacker, checkBall], plans: [{ angle: -60 * Math.PI / 180, power: .8 }, checkRun] }
              ]
            }
          },
          {
            id: 'def-draft', kind: 'card', title: 'Drafting',
            text: 'Skate close behind an ubu that’s moving fast (either team’s) and you ride its wake: less drag, so you glide about 10% farther. Handy for joining a rush, or for chasing one down.',
            rink: DEF_TEAM_RINK,
            bodies: [draftYou, draftMate, draftFar, draftBall],
            figure: {
              rink: DEF_TEAM_RINK, moves: true, layout: 'stack',
              caption: 'The same 45% launch.',
              view: { x: 60, y: 240, w: 600, h: 120 },
              panels: [
                { caption: 'On its own', expect: { travel: [330, 370] }, bodies: [draftYou, { x: 120, y: 120 }, draftFar, draftBall], plans: [{ angle: 0, power: .45 }] },
                { caption: 'Close behind a teammate: about 10% farther', expect: { travel: [375, 410] }, bodies: [draftYou, draftMate, draftFar, draftBall], plans: [{ angle: 0, power: .45 }, { angle: 0, power: .45 }] }
              ]
            }
          }
        ]
      },
      {
        id: 'supers', title: 'Supers', blurb: 'The meter, arming, and all eight supers.',
        doneTitle: 'Supers done', doneText: 'Fill the meter, arm at the right moment, and know what everyone else’s does. Next: fouls.',
        steps: [
          {
            id: 'sup-arm', kind: 'drill', title: 'Arm your super',
            text: 'Hitting the ball, checking opponents, saves, assists and passes all fill your super meter, and so does conceding a goal. When it’s full, arm your ubu’s super while you plan. It costs the whole meter and lasts about 3 seconds, or until it’s used. If it never connects, you get a quarter of the meter back. Each ubu brings one of eight supers; this one has Cannonball.',
            prompt: 'Your meter is full. Arm Cannonball with [[super:cannonball]] in the controls, then shoot.',
            hint: 'Press [[super:cannonball]] in the controls so it says Armed, then aim at the ball. Any power works; Cannonball does the rest.',
            win: 'Cannonball! Lit the moment it was hit.',
            miss: 'No Cannonball goal. Arm it first ([[super:cannonball]]), then hit the ball.',
            rink: SUPER_RINK,
            bodies: [armYou, armFar, armBall],
            supers: { 0: CANNONBALL },
            you: [0],
            demo: [{ angle: 0, power: .6, superArm: true }],
            success: ['super-hit', 'fireball'],
            figure: {
              rink: SUPER_RINK, moves: true, supers: { 0: CANNONBALL },
              view: { x: 380, y: 200, w: 600, h: 200 },
              panels: [
                { caption: 'Armed: twice as fast, and on fire', expect: { checks: ['super-hit', 'fire'], ballSpeed: [1100, 1250] }, bodies: [armYou, armFar, armBall], plans: [{ angle: 0, power: .6, superArm: true }] },
                { caption: 'The same 60% shot, not armed', expect: { checks: ['!super-used', '!fire'], ballSpeed: [550, 650] }, bodies: [armYou, armFar, armBall], plans: [{ angle: 0, power: .6 }] }
              ]
            }
          },
          {
            id: 'sup-gallery', kind: 'card', title: 'The eight supers (1 of 2)',
            text: 'Every ubu brings one of eight supers. Learn them all, because the other team has them too. Your team’s are marked Yours.',
            rink: SUPER_RINK,
            bodies: [armYou, armFar, armBall],
            figure: {
              rink: SUPER_RINK, moves: true, columns: 2,
              panels: [
                { superId: STALWART, caption: 'Stalwart: an anchor nothing moves, not even a fireball', supers: { 0: STALWART }, view: { x: 60, y: 200, w: 760, h: 240 }, expect: { checks: ['super-hit', 'no-goal-against'] }, bodies: [stalYou, stalShooter, stalBall], plans: [{ superArm: true, guard: true }, stalShot] },
                { superId: KNOCKOUT, caption: 'Knockout: the first opponent it hits sits out next turn', supers: { 0: KNOCKOUT }, view: { x: 300, y: 180, w: 640, h: 200 }, expect: { checks: ['knocked-out'] }, bodies: [{ x: 400, y: 300 }, { x: 600, y: 300 }, { x: 400, y: 480 }], plans: [{ angle: 0, power: .6, superArm: true }] },
                { superId: STICKY, caption: 'Sticky: grabs the ball and carries it', supers: { 0: STICKY }, view: { x: 220, y: 180, w: 640, h: 200 }, expect: { checks: ['super-hit', 'kept'] }, bodies: [{ x: 300, y: 300 }, { x: 900, y: 90 }, { x: 420, y: 300 }], plans: [{ angle: 0, power: .5, superArm: true }] },
                { superId: CANNONBALL, caption: 'Cannonball: a blast that lights the ball at once', supers: { 0: CANNONBALL }, view: { x: 340, y: 180, w: 640, h: 200 }, expect: { checks: ['super-hit', 'fire'] }, bodies: [armYou, armFar, armBall], plans: [{ angle: 0, power: .6, superArm: true }] }
              ]
            }
          },
          {
            id: 'sup-gallery-2', kind: 'card', title: 'The eight supers (2 of 2)',
            text: 'The other four.',
            rink: SUPER_RINK,
            bodies: [armYou, armFar, armBall],
            figure: {
              rink: SUPER_RINK, moves: true, columns: 2,
              panels: [
                { superId: MAGNET, caption: 'Magnet: pulls in a ball that comes near', rink: SUPER_TEAM_RINK, supers: { 0: MAGNET }, view: { x: 280, y: 100, w: 600, h: 190 }, expect: { checks: ['super-hit', 'touched'] }, bodies: [magnetYou, magnetMate, magnetFar, magnetBall], plans: [{ superArm: true }, magnetPass] },
                { superId: COLOSSUS, caption: 'Colossus: grows huge and blocks more', supers: { 0: COLOSSUS }, view: { x: 60, y: 160, w: 760, h: 240 }, expect: { checks: ['super-hit', 'no-goal-against'] }, bodies: [{ x: 200, y: 250 }, stalShooter, stalBall], plans: [{ superArm: true }, { angle: Math.PI, power: .6 }] },
                { superId: SHOCKWAVE, caption: 'Shockwave: blasts away opponents who come close', rink: SUPER_WALL_RINK, supers: { 0: SHOCKWAVE }, view: { x: 60, y: 120, w: 640, h: 200 }, expect: { checks: ['super-hit'] }, bodies: [{ x: 300, y: 300 }, { x: 600, y: 250 }, { x: 600, y: 350 }, { x: 150, y: 480 }], plans: [{ superArm: true }, { angle: Math.PI, power: .6 }, { angle: Math.PI, power: .6 }] },
                { superId: GHOST, caption: 'Ghost: skates straight through opponents', rink: SUPER_WALL_RINK, supers: { 0: GHOST }, view: { x: 260, y: 200, w: 700, h: 220 }, expect: { checks: ['super-hit', 'goal'] }, bodies: [ghostYou, ...ghostWall, ghostBall], plans: [{ angle: 0, power: .8, superArm: true }] }
              ]
            }
          },
          {
            id: 'sup-magnet', kind: 'drill', title: 'Magnet',
            text: 'Magnet pulls the ball toward your ubu whenever it comes within a couple of ubu-lengths, for as long as the super lasts. Stay in range and let the ball come to you.',
            prompt: 'Your teammate’s pass will go by out of reach. Arm Magnet and pull it in.',
            hint: 'Press [[super:magnet]] in the controls so it says Armed, and don’t launch: you’re already close enough.',
            win: 'Pulled in. Magnet did the reaching.',
            miss: 'It went by. Arm Magnet, and stay where you are.',
            rink: SUPER_TEAM_RINK,
            bodies: [magnetYou, magnetMate, magnetFar, magnetBall],
            supers: { 0: MAGNET },
            you: [0],
            plans: { 1: magnetPass },
            demo: [{ superArm: true }],
            success: ['super-hit', 'touched']
          },
          {
            id: 'sup-ghost', kind: 'drill', title: 'Ghost',
            text: 'Ghost skates through opposing ubus as if they weren’t there, while still playing the ball and bouncing off the boards. Walls of defenders stop being walls.',
            prompt: 'Two defenders are in the way. Arm Ghost and go straight through them to the ball.',
            hint: 'Arm Ghost with [[super:ghost]] in the controls, then aim straight at the ball, at least half power.',
            win: 'Straight through them.',
            miss: 'Blocked. Arm Ghost first, and aim right at the ball.',
            rink: SUPER_WALL_RINK,
            bodies: [ghostYou, ...ghostWall, ghostBall],
            supers: { 0: GHOST },
            you: [0],
            demo: [{ angle: 0, power: .8, superArm: true }],
            success: ['super-used', 'touched']
          },
          {
            id: 'sup-stalwart', kind: 'drill', title: 'Stalwart',
            text: 'Stalwart turns your ubu into an anchor: nothing knocks it around, and it stops any fireball, even one hard enough to blow straight through a Guard.',
            prompt: 'A fireball too strong for a Guard is coming. Arm Stalwart and stop it.',
            hint: 'Arm Stalwart with [[super:stalwart]] in the controls, and tap your ubu to Guard too so it stays put.',
            win: 'Immovable. Stalwart stops anything.',
            miss: 'It got through. Arm Stalwart; a Guard alone isn’t enough for this one.',
            rink: SUPER_RINK,
            bodies: [stalYou, stalShooter, stalBall],
            supers: { 0: STALWART },
            you: [0],
            plans: { 1: stalShot },
            demo: [{ superArm: true, guard: true }],
            success: ['super-hit', 'no-goal-against'],
            figure: {
              rink: SUPER_RINK, moves: true, supers: { 0: STALWART },
              view: { x: 60, y: 200, w: 760, h: 240 },
              panels: [
                { caption: 'Guard alone: beaten', expect: { checks: ['!no-goal-against'] }, bodies: [stalYou, stalShooter, stalBall], plans: [{ guard: true }, stalShot] },
                { caption: 'Stalwart and Guard: stopped dead', expect: { checks: ['super-hit', 'no-goal-against'] }, bodies: [stalYou, stalShooter, stalBall], plans: [{ superArm: true, guard: true }, stalShot] }
              ]
            }
          }
        ]
      },
      {
        id: 'fouls', title: 'Fouls', blurb: 'Goal camping and corner stalling.',
        doneTitle: 'Fouls done', doneText: 'Don’t park in your crease, and don’t sit on the ball in a corner. Next: the rest of ububall.',
        steps: [
          {
            id: 'fouls-camp', kind: 'drill', title: 'Goal camping',
            text: 'The half-circle in front of your goal is your crease. You can keep one ubu in it, or one for each opponent deep in your end if that’s more. Any more and your team is warned for goal camping. If you’re still camping when the next turn ends, every one of your ubus left in the crease gets a yellow card.',
            prompt: 'You were warned for goal camping: two of yours are in the crease. Move one of them out.',
            hint: 'Drag either ubu out of the crease. The [[warning]] by your goal turns into a check once your preview leaves it; tap it to read the warning.',
            win: 'Warning cleared. No cards.',
            miss: 'Still camping when the turn ended, so the ubus in the crease got yellow cards. Move one of them out.',
            rink: FOUL_RINK,
            bodies: [campYou, campMate, campFar, campBall],
            fouls: { crease: [true, false] },
            you: [0, 1],
            demo: [{ angle: -12 * Math.PI / 180, power: .6 }],
            success: 'not-carded'
          },
          {
            id: 'fouls-corner', kind: 'drill', title: 'Corner stalling',
            text: 'When the ball ends two turns in a row in the same corner, that corner is warned for stalling. If it’s still there when the next turn ends, the ball goes back to centre ice, and the side with more ubus in that corner gets yellow cards. An even count cards nobody.',
            prompt: 'The ball has been stuck in this corner for two turns, and you’re the only one in there. Get it out before the turn ends.',
            hint: 'Pass it out front to your teammate. Tap the [[warning]] in the corner to see who would be carded.',
            win: 'Out of the corner. No reset, no card.',
            miss: 'Still in the corner, so it went back to centre ice. Knock it out toward your teammate.',
            rink: FOUL_RINK,
            bodies: [stallYou, stallMate, stallFar, stallBall],
            fouls: { corner: 1, cornerTurns: 2 },
            you: [0],
            demo: [{ angle: 135 * Math.PI / 180, power: .5 }],
            success: ['no-corner-reset', 'not-carded']
          },
          {
            id: 'fouls-cards', kind: 'card', title: 'Yellow cards',
            text: 'A carded ubu goes back to its starting spot with an empty super meter and sits out the next turn: frozen, no guard, and everything passes straight through it. A warning goes away the moment you fix it during play, so watch for the check on your preview. A goal clears every warning.',
            rink: FOUL_RINK,
            bodies: [{ x: 430, y: 170 }, cardMate, campFar, { x: 474, y: 165 }]
          }
        ]
      },
      {
        id: 'modes', title: 'The rest of ububall', blurb: 'Pulse, Blitz, Classic, big rinks, friends, replays and the Mint.',
        doneTitle: 'Tour done', doneText: 'That’s ububall. Go play.',
        steps: [
          {
            id: 'modes-pulse-steer', kind: 'drill', title: 'Pulse: steer',
            text: 'In Pulse every turn lasts one second, and nothing stops in between: when the second is up, everyone plans again from wherever they are, still moving. Your launch turns you toward its arrow, so to get somewhere, aim right at it, even mid-slide. No launch and you keep coasting; a tiny one stops you.',
            prompt: 'The first second played and froze with you sliding past the ball. Steer to it.',
            hint: 'Aim straight at the ball, 40% power or more. Your slide doesn’t need correcting.',
            win: 'Got there. In Pulse, aim where you want to go.',
            miss: 'Missed it. Aim right at the ball, with a bit more power.',
            rink: PULSE_RINK,
            bodies: [steerYou, steerFar, steerBall],
            lead: steerLead,
            you: [0],
            demo: [{ angle: 50 * Math.PI / 180, power: .6 }],
            success: 'touched',
            figure: {
              rink: PULSE_RINK, moves: true, lead: steerLead,
              view: { x: 100, y: 60, w: 840, h: 340 },
              panels: [
                { caption: 'No launch: you slide on past', expect: { checks: ['!touched'], endSpeed: [100, 250] }, bodies: [steerYou, steerFar, steerBall], plans: [null] },
                { caption: 'Aim at the ball: you turn right to it', expect: { checks: ['touched'] }, bodies: [steerYou, steerFar, steerBall], plans: [{ angle: 50 * Math.PI / 180, power: .6 }] },
                { caption: 'A tiny launch: you stop dead', expect: { checks: ['!touched'], endSpeed: [0, 20] }, bodies: [steerYou, steerFar, steerBall], plans: [{ angle: Math.PI, power: .05 }] }
              ]
            }
          },
          {
            id: 'modes-pulse-carry', kind: 'drill', title: 'Pulse: still in play',
            text: 'When a Pulse turn ends, the play doesn’t. A pass in flight is still a pass, a burning ball stays lit, and a super keeps running until its time is up. So you can one-time a pass your teammate launched last turn.',
            prompt: 'Your teammate’s pass froze in mid-flight. One-time it.',
            hint: 'Follow the ball’s preview line and aim to meet it, at about 40% power.',
            win: 'Snapped it, off a pass from last turn.',
            miss: 'Missed the pass. Meet it on its line.',
            rink: PULSE_TEAM_RINK,
            bodies: [carryYou, carryMate, carryFar, carryBall],
            lead: carryLead,
            you: [0],
            demo: [{ angle: 100 * Math.PI / 180, power: .4 }],
            success: 'snap'
          },
          {
            id: 'modes-blitz', kind: 'drill', title: 'Blitz',
            text: 'Blitz gives you five seconds, in total, to plan and set up all your ubus each turn. When the clock runs out, everything you’ve planned launches as it is, and any ubu you haven’t touched just coasts. So plan your most important move first.',
            prompt: 'Five seconds. Score.',
            hint: 'Drag from your ubu toward the open lower half of the goal, past the ball, and let go.',
            win: 'Goal, inside the clock.',
            miss: 'Not in. Aim low, under the goalie, and don’t wait for the clock.',
            rink: BLITZ_RINK,
            bodies: [blitzYou, blitzGoalie, blitzBall],
            you: [0],
            demo: [{ angle: 3 * Math.PI / 180, power: .6 }],
            success: 'goal'
          },
          {
            id: 'modes-classic', kind: 'card', title: 'Standard and Classic',
            text: 'Every lesson so far was Classic: every ubu plays the same, with no supers. Standard ububall, the main game, plays each ubu with its own stats from its DNA (how quick it is, how hard it shoots, how big and heavy it is) and its own super. Pick your team with that in mind. Classic, Pulse and Blitz combine any way you like.',
            rink: STANDARD_RINK,
            bodies: statShot,
            figure: {
              rink: STANDARD_RINK, moves: true,
              caption: 'The same 60% shot.',
              view: { x: 360, y: 200, w: 620, h: 200 },
              panels: [
                { caption: 'Classic: every ubu the same', rink: { mode: 'classic', left: 1, right: 1, size: 'standard' }, expect: { goal: true, ballSpeed: [550, 650] }, bodies: statShot, plans: [{ angle: 0, power: .6 }] },
                { caption: 'Standard, a quick ubu: much harder', stats: { 0: { impulse: 255 } }, expect: { goal: true, ballSpeed: [700, 800] }, bodies: statShot, plans: [{ angle: 0, power: .6 }] },
                { caption: 'Standard, a slow ubu: stops short', stats: { 0: { impulse: 0 } }, expect: { goal: false, ballSpeed: [300, 400] }, bodies: statShot, plans: [{ angle: 0, power: .6 }] }
              ]
            }
          },
          // Tour stops: the card on a real screen, with rings around what it's about (`spots`, CSS selectors).
          {
            id: 'modes-board', kind: 'stop', title: 'New match',
            text: 'New match sets up a game against the CPU. Pick Standard or [[pulse]], then turn [[classic]] and [[blitz]] on to mix them in, or leave them off. Pick a rink, from Small (one or two a side) up to Huge (seven or eight), and how many goals win. Use [[fewer]] and [[add]] to resize both teams, or tap the match size to set them separately. Tap the CPU difficulty to change its Brain and Brawn.',
            stop: { screen: 'play', board: true, spots: ['#board-size', '#play-style', '.mode-options', '#rules-setup'] }
          },
          {
            id: 'modes-custom', kind: 'stop', title: 'Custom rules',
            text: '[[custom]] opens the rules editor, where you can change almost anything: the rink, the goals, the physics, the fouls, stats and supers. The Supers lessons ran on custom rules: equal stats, with supers on.',
            stop: { screen: 'play', board: true, open: 'custom', spots: ['#custom-open'], shownSpots: ['#custom-rules'] }
          },
          {
            id: 'modes-friends', kind: 'stop', title: 'Play a friend',
            text: 'Open a side’s controls and choose [[friend]] to play someone on this device. You each plan in secret, one after the other. Lay the device flat between you and turn on Tabletop with [[tabletop]] (above the rink, in a friend match): the controls turn to face whoever is planning, so nobody has to pass it around.',
            stop: { screen: 'play', board: true, spots: ['.board-controller'] }
          },
          {
            id: 'modes-online', kind: 'stop', title: 'Play online',
            text: '[[play-online]] invites a friend with a link, or finds you a match against someone new. Close it ([[close]]) to carry on.',
            stop: { screen: 'play', open: 'online', spots: ['#online-open'] }
          },
          {
            id: 'modes-replays', kind: 'stop', title: 'Replays',
            text: '[[replays]] keeps your latest 25 matches automatically, to watch again. Pin the ones you want to keep. Close it ([[close]]) to carry on.',
            stop: { screen: 'play', open: 'replays', spots: ['#replays-open'] }
          },
          {
            id: 'modes-mint', kind: 'stop', title: 'Ubu Mint',
            text: 'Ubus are minted here, each with its own serial number. Signing up gets you a free Bonus Pack, there’s another every day, and one more for finishing this tour: three ubus each, nine in all, enough for a full team of eight.',
            stop: { screen: 'mint', spots: ['.site-nav a[href="/mint"]'] }
          },
          {
            id: 'modes-collection', kind: 'stop', title: 'Collection',
            text: 'Every ubu you own lives in your Collection. Its DNA sets its stats and supers. Uboids have custom artwork. Pick your team from it on the New match board.',
            stop: { screen: 'collection', spots: ['.site-nav a[href="/collection"]'] }
          }
        ]
      }
    ]
  };

  if (typeof module === 'object' && module.exports) module.exports = lessons; else root.ububallTourLessons = lessons;
})(typeof globalThis !== 'undefined' ? globalThis : this);
