/* Versioned match rulesets: one schema for defaults, validation, editor labels and rules files. See docs/rules-file.md. */
(function(root) {
  'use strict';
  // FORMAT is the rules file layout. DEFAULTS names the standard value of every setting: bump it
  // when a setting is added or its standard value changes, recording the new value against the new
  // version so older rules keep resolving to what they meant.
  const FORMAT = 1, DEFAULTS = 7;
  const MAX_FILE_LENGTH = 16384, MAX_NAME = 60;
  const MIN_TEAM_SIZE = 1, MAX_TEAM_SIZE = 8;
  const BALL_RADIUS = 18, UBU_RADIUS = 25, EPS = 1e-6;

  const number = (key, group, label, unit, value, min, max, extra = {}) => ({
    key, group, label, unit, kind: 'number', standard: { 3: value }, min, max,
    ...extra
  });
  const toggle = (key, group, label, extra = {}) => ({
    key, group, label, kind: 'bool', standard: { 3: true }, ...extra
  });
  const tuningFields = (prefix, group, values, when) => values.map(([key, label, unit, value, min, max, help]) =>
    number(`${prefix}.${key}`, group, label, unit, value, min, max, { when, help }));
  const tickDisplay = { unit: 's', scale: 1 / 240 };
  const victoryGroup = 'Clock and victory';
  const superEffects = {
    stalwart: 'Lets an ubu dig in and resist hits.',
    knockout: 'Lets an ubu stun the next opponent it hits.',
    sticky: 'Lets an ubu grab and carry the ball.',
    cannonball: 'Lets an ubu blast the ball away on contact.',
    magnet: 'Lets an ubu pull a nearby ball toward itself.',
    colossus: 'Lets an ubu grow bigger and heavier.',
    shockwave: 'Lets an ubu blast nearby opponents away.',
    ghost: 'Lets an ubu pass through opponents.'
  };
  const superTuning = [
    [['launch', 'Launch speed multiplier', '×', .5, 0, 2, "How fast an ubu can launch while this super is active."], ['friction', 'Friction multiplier', '×', 3, 0, 8, "How quickly Stalwart slows down and digs in."]],
    [['stunTurns', 'Stun duration', 'turns', 1, 1, 12, "How many turns the hit opponent sits out."]],
    [['holdTicks', 'Carry duration', 'ticks', 480, 1, 1920, "How long Sticky can hold the ball after grabbing it."], ['friction', 'Carrier friction multiplier', '×', 1.5, 0, 8, "How quickly Sticky slows down while carrying the ball."]],
    [['impulse', 'Extra collision impulse', '×', 1, 0, 4, "How much extra force Cannonball adds when it hits the ball."]],
    [['radius', 'Pull radius', 'px', 190, 1, 600, "How close the ball must be before Magnet starts pulling it."], ['pull', 'Pull acceleration', 'px/s²', 1000, 0, 4000, "How strongly Magnet pulls the ball."]],
    [['radius', 'Grown radius', 'px', 56.25, 1, 60, "How big Colossus can grow."], ['mass', 'Grown mass', 'mass', 3 * Math.sqrt(1.5) * 1.5, .25, 20, "How heavy Colossus gets once fully grown."],
      ['growTicks', 'Growth duration', 'ticks', 40, 1, 240, "How long Colossus takes to reach full size."], ['launch', 'Launch speed multiplier', '×', .75, 0, 2, "How fast an ubu can launch while this super is active."]],
    [['radius', 'Trigger and blast radius', 'px', 170, 1, 500, "How close an opponent needs to get to trigger Shockwave, and how far the blast reaches."], ['force', 'Blast impulse', 'mass·px/s', 1100, 0, 4000, "How hard the first Shockwave pushes opponents away."], ['repel', 'Repel acceleration', 'px/s²', 550, 0, 3000, "How strongly Shockwave keeps pushing nearby opponents after the first blast."]],
    []
  ];

  // Every setting, in editor order. `standard` maps a defaults version to the value from that
  // version on. `when` names the setting value that makes this one apply. For editors: `show` is
  // the unit and scale a value is shown in, `onValue` the value a nullable setting takes when
  // switched on, and `end` / `team` name the goal a setting belongs to and the team defending it.
  const FIELDS = Object.freeze([
    { key: 'victory.goals', group: 'Clock and victory', label: 'Goals to win', unit: 'goals', kind: 'int', min: 1, max: 25, basic: true, nullable: true, nullSince: 3, nullLabel: 'Off', onValue: 5,
      standard: { 1: 5 } },
    number('victory.time', victoryGroup, 'Match clock', 'ticks', null, 1, 864000, { help: "How much live play the match gets. The clock pauses while you plan.", kind: 'int', nullable: true, nullLabel: 'Off', onValue: 72000, show: tickDisplay, basic: true }),
    number('victory.turns', victoryGroup, 'Turn limit', 'turns', null, 1, 5000, { kind: 'int', nullable: true, nullLabel: 'Off', onValue: 30, basic: true }),
    number('victory.margin', victoryGroup, 'Winning margin', 'goals', 1, 1, 5, { help: "How many goals ahead a team must be to win by reaching the goal target.", kind: 'int', basic: true }),
    { ...toggle('victory.deuce', victoryGroup, 'Deuce / Advantage', { help: "When both teams are one goal short of the target, a team needs at least a two-goal lead to win.", basic: true, requires: 'victory.goals' }), standard: { 3: false } },
    { key: 'victory.tiebreak', group: victoryGroup, label: 'Tied at the cap', help: 'What happens if the score is tied when time or turns run out.', kind: 'choice', basic: true,
      choices: ['sudden-death', 'draw', 'margin'], choiceLabels: { 'sudden-death': 'Sudden death', draw: 'Draw', margin: 'Play to margin' }, standard: { 3: 'sudden-death' } },
    { key: 'planning.milliseconds', group: 'Clock and victory', label: 'Planning clock', unit: 'ms', kind: 'int', min: 1000, max: 600000, step: 500, nullable: true, nullLabel: 'Untimed', onValue: 30000, show: { unit: 's', scale: 1 / 1000 }, basic: true,
      standard: { 1: null }, help: 'Time each player has to plan a turn. CPUs are not timed.' },
    { key: 'turn.end', group: 'Clock and victory', label: 'Turn ends', kind: 'choice', choices: ['settle', 'time'], choiceLabels: { settle: 'When the ice settles', time: 'After a set time' }, basic: true,
      standard: { 1: 'settle' }, help: 'Let the ball and ubus come to rest, or pause after a set time and pick up their movement next turn.' },
    { key: 'turn.ticks', group: 'Clock and victory', label: 'Simulation time', unit: 'ticks', kind: 'int', min: 24, max: 2880, step: 24, when: { 'turn.end': 'time' }, show: { unit: 's', scale: 1 / 240 }, basic: true,
      standard: { 1: 240 }, help: 'How long the ball and ubus can move before you plan the next turn.' },
    { key: 'stats.mode', group: 'Ubu stats', label: 'Stats', kind: 'choice', choices: ['dna', 'equal'], choiceLabels: { dna: 'From DNA', equal: 'Equalized' }, basic: true,
      standard: { 1: 'dna' }, help: 'Equalized plays every ubu with standard stats, keeping looks and voices.' },
    { key: 'supers.enabled', group: 'Supers', label: 'Supers', kind: 'bool', basic: true,
      standard: { 1: true } },
    ...['left', 'right'].flatMap((end, team) => {
      const where = `${end[0].toUpperCase()}${end.slice(1)} team`;
      return [
        { key: `roster.${end}.count`, group: 'Rosters and kickoff', end, team, label: `${where} ubus`, unit: 'ubus', kind: 'int', min: MIN_TEAM_SIZE, max: MAX_TEAM_SIZE, step: 1, basic: true,
          standard: { 1: 3 } },
        { key: `roster.${end}.formation`, group: 'Rosters and kickoff', end, team, label: `${where} formation`, kind: 'formation', nullable: true, nullLabel: 'Automatic', basic: true,
          standard: { 1: null } }
      ];
    }),
    { key: 'rink.width', group: 'Rink', label: 'Width', unit: 'px', kind: 'int', min: 440, max: 1760, step: 10, basic: true,
      standard: { 1: 880 } },
    { key: 'rink.height', group: 'Rink', label: 'Height', unit: 'px', kind: 'int', min: 240, max: 960, step: 10, basic: true,
      standard: { 1: 480 } },
    { key: 'rink.corner', group: 'Rink', label: 'Corner radius', unit: 'px', kind: 'int', min: 0, max: 480, step: 5, basic: true,
      standard: { 1: 100 } },
    ...['left', 'right'].flatMap((end, team) => {
      const where = `${end[0].toUpperCase()}${end.slice(1)} goal`;
      return [
        { key: `goals.${end}.width`, group: 'Goals', end, team, label: `${where} opening`, unit: 'px', kind: 'int', min: 40, max: 960, step: 2, basic: true,
          standard: { 1: 140 } },
        { key: `goals.${end}.offset`, group: 'Goals', end, team, label: `${where} position`, unit: 'px', kind: 'int', min: -480, max: 480, step: 2, basic: true,
          standard: { 1: 0 }, help: 'Moves the goal up or down along the end boards. Higher values move it down.' },
        { key: `goals.${end}.depth`, group: 'Goals', end, team, label: `${where} depth`, unit: 'px', kind: 'int', min: 20, max: 120, step: 1,
          standard: { 1: 38 } },
        { key: `goals.${end}.crease`, group: 'Goals', end, team, label: `${where} crease`, unit: 'px', kind: 'int', min: 40, max: 300, step: 2,
          standard: { 1: 80 }, help: 'Sets the size of the area in front of the goal where the crease rule applies.' }
      ];
    }),
    { key: 'ice.ballFriction', group: 'Ball and ice', label: 'Ball friction', unit: 'px/s²', kind: 'int', min: 0, max: 400, step: 5, basic: true,
      standard: { 1: 85 } },
    { key: 'ice.ubuFriction', group: 'Ball and ice', label: 'Ubu friction', unit: '%', kind: 'int', min: 25, max: 400, step: 5, basic: true,
      standard: { 1: 100 }, help: 'Higher values make ubus slow down and stop sooner.' },
    number('stats.strength', 'Ubu stats', 'Stat difference strength', '%', 100, 0, 150, { help: "How much each ubu’s own stats affect play. At zero, they all play with the same stats.", when: { 'stats.mode': 'dna' } }),
    ...tuningFields('ball', 'Ball and ice', [
      ['radius', 'Ball radius', 'px', 18, 4, 32, "How big the ball is. A smaller ball fits through tighter gaps."], ['mass', 'Ball mass', 'mass', 1, .25, 6, "How heavy the ball is. A heavier ball is harder to knock away."],
      ['grip', 'Ball grip', '×', .3, 0, 1, "How much friction the ball has when it rubs against an ubu or the boards."], ['bounce', 'Ball contact restitution multiplier', '×', 1, 0, 1.5, "How bouncy collisions with the ball are."],
      ['drag', 'Quadratic ball drag', '1/px', .00015, 0, .001, "How quickly fast shots lose speed as they travel."], ['curve', 'Ball curve coefficient', '×', .06, 0, .25, "How sharply the ball bends when it spins."],
      ['spinDecay', 'Ball spin deceleration', 'rad/s²', 5, 0, 40, "How quickly the ball stops spinning."]
    ]),
    ...tuningFields('ubu', 'Ubu movement', [
      ['radius', 'Base ubu radius', 'px', 25, 12, 39, "How big an ubu starts out before its own stats are applied."], ['mass', 'Base ubu mass', 'mass', 3, .5, 15, "How heavy an ubu starts out before its own stats are applied."],
      ['launch', 'Launch speed', 'px/s', 720, 120, 1800, "How fast an ubu can launch before its own stats are applied."], ['traction', 'Base ice friction', 'px/s²', 150, 0, 400, "How much the ice slows a sliding ubu."],
      ['tractionExponent', 'Traction stat exponent', '×', .7, 0, 2, "How strongly an ubu’s Traction stat changes how quickly it slows down."], ['grip', 'Base grip', '×', .3, .01, 1, "How much an ubu grips during contact with the ball, another ubu, or the boards."],
      ['maxSpin', 'Maximum launch spin', 'rad/s', 20, 1, 60, "How fast an ubu can spin when launched."], ['spinDecay', 'Spin deceleration', 'rad/s²', 5, 0, 40, "How quickly an ubu loses spin."],
      ['settledSpinDecay', 'Settled ice spin deceleration', 'rad/s²', 30, 0, 100, "How quickly remaining spin fades once the ball and ubus are barely moving."],
      ['curve', 'Ubu curve coefficient', '×', .06, 0, .25, "How sharply an ubu curves while sliding and spinning."]
    ]),
    ...tuningFields('contact', 'Contact', [
      ['bounce', 'Body restitution', '×', .88, 0, 1, "How much two bodies bounce apart when they collide."], ['spinTransfer', 'Contact spin transfer', '×', 1, 0, 2, "How much a collision changes each body’s spin."],
      ['strikePower', 'Close strike extra speed', '×', .5, 0, 2, "How much extra ball speed a close-range strike can add."], ['strikeGain', 'Launch strike gain', '×', 1, 0, 4, "How much spin a launched ubu can put on the ball when it hits."],
      ['closeSpinGain', 'Point-blank strike gain', '×', 2, 0, 6, "How much stronger the strike can be when the ubu starts right next to the ball."], ['strikeRange', 'Close strike range in ball radii', '×', 4, .5, 12, "How far from the ball an ubu can start and still get the close-strike boost."],
      ['strikeSpeed', 'Close strike minimum speed', 'px/s', 180, 0, 1000, "How fast an ubu must be moving to give the ball an extra burst of speed."],
      ['spinStrikeOmega', 'Spin strike minimum spin', 'rad/s', 10, 0, 60, "How fast the ubu needs to spin for a close hit to count as a Spin Strike."],
      ['strikeSpinCap', 'Ball spin limit after a strike', 'rad/s', 24, 1, 80, "The fastest a strike can make the ball spin."]
    ]),
    ...['wall', 'post', 'net'].flatMap((surface, i) => [
      ...tuningFields(`surfaces.${surface}`, 'Boards, posts and net', [
        ['restitution', `${surface} restitution`, '×', [.82, .96, .60][i], 0, 1, `How much speed the ball keeps when it bounces off the ${surface}.`],
        ['ubuRestitutionCap', `${surface} ubu restitution cap`, '×', [.95, 1, .95][i], 0, 1, `Limits how hard an ubu can bounce off the ${surface}.`],
        ['gripScale', `${surface} grip multiplier`, '×', [1, 1.45, 1][i], 0, 3, `How much the ${surface} grabs a body sliding or spinning against it.`],
        ['spinKeep', `${surface} spin retention`, '×', [.5, 1, .5][i], 0, 1, `How much spin stays after a bounce off the ${surface}.`]
      ]),
      { ...toggle(`surfaces.${surface}.meteorBank`, 'Boards, posts and net', `${surface} preserves fireball speed`), standard: { 3: i !== 2 }, help: `Lets a fireball keep its speed when it bounces off the ${surface}.` }
    ]),
    number('supers.meter.spent', 'Supers', 'Meter spent on activation', '%', null, 0, 100, { help: "How much of the meter is spent when you use a super.", nullable: true, nullLabel: 'All', onValue: 100, when: { 'supers.enabled': true } }),
    number('supers.meter.starting', 'Supers', 'Starting meter override', '%', null, 0, 100, { help: "How much super meter each ubu starts with. From rating uses its own rating.", nullable: true, nullLabel: 'From rating', onValue: 0, when: { 'supers.enabled': true } }),
    ...tuningFields('supers.meter', 'Supers', [
      ['threshold', 'Activation threshold', '%', 100, 1, 100, "How full the meter needs to be before you can use a super."],
      ['rate', 'Meter gain multiplier', '×', .85, 0, 5, "How quickly everyone earns super meter."], ['ball', 'Ball contact gain', '%', 8, 0, 100, "How much meter an ubu can earn for hitting the ball."],
      ['check', 'Check gain', '%', 4, 0, 100, "How much meter an ubu can earn for hitting an opponent."], ['conceded', 'Conceding gain', '%', 6, 0, 100, "How much meter the defending team gets after letting in a goal."],
      ['ace', 'Ace gain', '%', 10, 0, 100, "How much meter the scorer gets for a goal on the first launch after kickoff."], ['save', 'Save gain', '%', 6, 0, 100, "How much meter an ubu earns for saving a shot."],
      ['assist', 'Assist gain', '%', 4, 0, 100, "How much meter an ubu earns for setting up a goal."], ['pass', 'Pass gain', '%', 4, 0, 100, "How much meter the receiver earns from a completed pass."],
      ['teammate', 'Shared gain', '×', .28, 0, 1, "How much meter teammates pick up when an ubu earns meter."], ['passerShare', 'Passer share of pass gain', '×', .5, 0, 1, "How much of the pass reward also goes to the ubu who sent it."], ['minSpeed', 'Contact minimum speed', 'px/s', 60, 0, 1000, "How hard a hit needs to be to earn meter."],
      ['cooldownTicks', 'Contact gain cooldown', 'ticks', 360, 0, 2400, "How long an ubu waits before another hit can earn meter."],
      ['durationScale', 'Super duration multiplier', '×', 1, .1, 2, "Makes all supers last longer or wear off sooner."], ['refundScale', 'Super refund multiplier', '×', 1, 0, 4, "Changes how much meter supers return when they end."],
      ['masteryDuration', 'Mastery duration multiplier', '×', 1, 0, 1, "Changes the extra time a super gets from mastery."],
      ['masteryRefund', 'Mastery refund multiplier', '×', 1, 0, 4, "Changes the extra meter a super gives back from mastery."]
    ], { 'supers.enabled': true }),
    ...Object.entries(superEffects).flatMap(([key, help], i) => {
      const group = key[0].toUpperCase() + key.slice(1);
      const prefix = `supers.${key}`;
      return [
        toggle(`${prefix}.enabled`, group, `Enable ${group}`, { when: { 'supers.enabled': true }, help }),
        ...tuningFields(prefix, group, [
          ['ticks', 'Active duration', 'ticks', 720, 1, 1920, "How long this super can stay active."], ['refund', 'Missed super refund', '%', 25, 0, 100, "How much meter you get back when the super ends without connecting."], ...superTuning[i]
        ], { 'supers.enabled': true, [`${prefix}.enabled`]: true })
      ];
    }),
    ...[
      ['guard', 'Lets an ubu brace for a hit instead of launching.', 'Guard and Iron saves', [
        ['brake', 'Guard motion retained at launch', '×', .25, 0, 1, "How much slide and spin an ubu keeps when it switches to Guard."], ['boost', 'Guard stat multiplier', '×', 1.25, 1, 2, "How much Guard boosts an ubu’s reach, grip on the ice, and ability to take a hit."],
        ['reachCap', 'Guard reach cap floor', 'px', 37.5, 1, 60, "Keeps the reach limit from being too low for small ubus on Guard."], ['frictionCap', 'Guard friction cap', 'px/s²', 225, 1, 900, "Limits how quickly a guarding ubu can slow down on the ice."],
        ['statCap', 'Guard strength and stability cap', '×', 1.5, 1, 4, "Caps how much Guard can improve hitting power and resistance to hits."], ['bounceFloor', 'Guard minimum bounce', '×', 2 / 3, 0, 1, "Sets the least an ubu can bounce when guarding."],
        ['bounce', 'Guard bounce scale', '×', .75, 0, 1, "Changes how much an ubu bounces while guarding."], ['fireResistance', 'Guard fire resistance', '×', 2, 0, 10, "How well a guarding ubu stands up to a fireball."]
      ]],
      ['iron', "Lets a guarding ubu stop an opponent’s fireball with an Iron Save, and trap a teammate’s fireball or fast pass.", 'Guard and Iron saves', [
        ['boost', 'Iron Guard stat multiplier', '×', 1.5, 1, 3, "How much stronger an ubu’s Guard gets after an Iron Save."], ['cooldown', 'Iron save cooldown', 'ticks', 48, 0, 2400, "How long an ubu waits before it can make another Iron Save."],
        ['frictionCap', 'Iron Guard friction cap', 'px/s²', 270, 1, 900, "Limits how quickly an ubu in Iron Guard can slow down."], ['statCap', 'Iron strength and stability cap', '×', 2, 1, 5, "Caps hitting power and resistance to hits after an Iron Save."],
        ['bounceFloor', 'Iron minimum bounce', '×', .4, 0, 1, "Sets the least an ubu can bounce while in Iron Guard."], ['bounce', 'Iron bounce scale', '×', .5, 0, 1, "Changes how much an ubu bounces while in Iron Guard."],
        ['ballKeep', 'Motion retained after an Iron Save', '×', .1, 0, 1, "How much movement and spin the ball and the saver keep after the stop."], ['fireResistance', 'Iron Guard fire resistance', '×', 4, 0, 10, "How well an ubu in Iron Guard stands up to another fireball."],
        ['blastRadius', 'Iron blast radius', 'px', 85, 0, 300, "How far the burst from an Iron Save reaches."], ['blastForce', 'Iron blast impulse', 'mass·px/s', 400, 0, 2000, "How hard an Iron Save pushes nearby ubus away."],
        ['blastTeammate', 'Teammate share of Iron blast', '×', .4, 0, 1, "How much of the Iron Save’s push teammates feel."], ['friendlySpeed', 'Friendly trap pass speed', 'px/s', 175, 0, 1500, "How fast a teammate’s pass has to be for a guarding ubu to trap it."]
      ]],
      ['fire', "Lets fast shots catch fire and hit harder.", 'Fire and heat', [
        ['orange', 'Orange heat speed', '× launch', .75, 0, 3, "How fast the ball has to move before it glows orange."], ['red', 'Red heat speed', '× launch', 1, 0, 3, "How fast the ball has to move before it glows red."],
        ['redHot', 'High heat speed', '× launch', 800 / 720, 0, 3, "How fast the ball has to move to reach the hottest glow before ignition."], ['threshold', 'Fire activation speed', '× launch', 840 / 720, .1, 4, "How fast the ball needs to move to start catching fire."],
        ['sustain', 'Sustaining fire speed', '× launch', .70, 0, 3, "How fast a fireball needs to keep moving to stay lit."], ['ticks', 'Ignition delay', 'ticks', 60, 1, 480, "How long a shot must stay fast enough to catch fire."],
        ['curve', 'Fireball curve coefficient', '×', .08, 0, .25, "How sharply a spinning fireball curves."], ['driveMin', 'Minimum hot drive speed', 'px/s', 60, 0, 1000, "How fast an ubu must move into a fireball to help it keep its speed."],
        ['driveMax', 'Full hot drive speed', 'px/s', 140, 1, 1500, "How fast an ubu must move into a fireball to give it the full drive boost."],
        ['strength', 'Fireball impact strength', '×', 2.8, 0, 8, "How easily a fireball can power through an ubu."], ['minImpactSpeed', 'Fire and Iron impact speed threshold', 'px/s', 50, 0, 800, "Below this ball speed, contact can’t trigger a fireball plow or an Iron Save."],
        ['plowBlend', 'Plow effective mass blend', '×', 4, 0, 10, "How much a fireball acts like a heavier ball when it barrels through an ubu."]
      ]],
      ['drafting', "Lets an ubu glide farther by following close behind another ubu.", 'Drafting', [
        ['minLeadSpeed', 'Leader minimum speed', 'px/s', 240, 0, 1500, "How fast the front ubu has to move for another ubu to draft behind it."], ['minSpeed', 'Follower minimum speed', 'px/s', 110, 0, 1500, "How fast the following ubu has to move to start drafting."],
        ['maxGap', 'Drafting gap', 'px', 95, 1, 400, "How far behind another ubu you can be and still draft."], ['minAlign', 'Minimum alignment cosine', '×', .8, 0, .99, "How straight you need to follow the ubu ahead. Higher values demand closer alignment."],
        ['frictionCut', 'Friction reduction', '×', .4, .01, .99, "How much more freely an ubu glides while drafting."], ['exp', 'Pack Draft stat exponent', '×', .5, 0, 2, "How strongly teammate stats affect the extra glide from drafting together."],
        ['maxCut', 'Maximum Pack Draft reduction', '×', .65, 0, .99, "Caps how much drafting behind a teammate reduces friction."]
      ]],
      ['daze', "Lets hard hits slow an ubu’s next launch.", 'Daze and checks', [
        ['speed', 'Minimum knock speed', 'px/s', 250, 0, 1500, "How hard a hit must be to daze an ubu."], ['scale', 'Daze per knock speed divisor', 'px/s', 2850, 100, 10000, "How quickly daze builds from hard hits. Higher values make each hit daze less."],
        ['hit', 'Maximum daze per hit', '×', .2, 0, .9, "Caps the daze a single hit can cause."], ['free', 'Daze without speed loss', '×', .15, 0, .9, "How much daze an ubu can take before its next launch slows down."], ['max', 'Maximum daze', '×', .4, .01, .95, "Caps how much daze can build up before an ubu launches again."]
      ]],
      ['passing', "Lets teammates earn pass credit and turn a quick pass into a Snap shot.", 'Passing and Snap', [
        ['minPassSpeed', 'Snap incoming speed', 'px/s', 180, 0, 1500, "How fast a pass must be moving to set up a Snap shot."], ['minDrive', 'Snap drive speed', 'px/s', 140, 0, 1500, "How fast the receiver must move into the pass to turn it into a Snap shot."],
        ['redirect', 'Snap redirect strength', '×', .35, 0, 2, "How much extra speed a Snap shot can add to a pass."], ['heatTicks', 'Snap heat bonus', 'ticks', 30, 0, 480, "How much a Snap shot speeds up the ball catching fire."],
        ['snapExp', 'Tape-to-Tape stat exponent', '×', .75, 0, 2, "How strongly the passer’s and receiver’s stats affect a Snap shot."], ['minCreditSpeed', 'Pass credit minimum speed', 'px/s', 140, 0, 1500, "How fast the ball must be moving for a pass to count."],
        ['snapEnergy', 'Maximum skater energy share transferred on Snap', '×', .45, 0, 1, "Caps how much speed the receiver can give up to boost a Snap shot."]
      ]],
      ['checks', "Turns on check credit and extra grip for glancing hits.", 'Daze and checks', [
        ['minRelSpeed', 'Hip clip minimum relative speed', 'px/s', 210, 0, 1500, "How hard two opponents must meet for a glancing hit to count as a Hip Clip."],
        ['glanceRatio', 'Hip clip tangent to normal speed ratio', '×', 1.05, 0, 3, "How glancing a hit needs to be to count as a Hip Clip."], ['gripBoost', 'Hip clip grip bonus', '×', .55, 0, 3, "How much extra grip a glancing Hip Clip gets."],
        ['minKnock', 'Check credit minimum knock', 'px/s', 250, 0, 1500, "How hard an ubu must knock an opponent away to get credit for a check."], ['wideStance', 'Wide Stance stat exponent', '×', 1, 0, 2, "How strongly Stability helps an ubu resist spin from a glancing check."]
      ]],
      ['rim', "Lets ubus use spin to slide around rounded corners.", 'Rim moves', [
        ['maxNormal', 'Rim maximum normal speed', 'px/s', 190, 0, 1500, "How hard an ubu can hit the corner head-on and still ride along it."], ['minTangent', 'Rim minimum tangent speed', 'px/s', 150, 0, 1500, "How fast an ubu must slide along the corner to ride it."],
        ['bounceScale', 'Rim bounce scale', '×', .35, 0, 1, "How much an ubu bounces away from the boards during a rim move."], ['spinKeep', 'Rim spin retention', '×', .92, 0, 1, "How much an ubu keeps spinning as it rides a corner."],
        ['checkGrip', 'Counter-rim grip multiplier', '×', 1.25, 0, 3, "How much the boards grab an ubu spinning against the direction of its slide."]
      ]],
      ['dribble', "Lets ubus carry, orbit, shield, and snap-release the ball with Soft Touch, Pocket Orbit, Cradle Cut, Wrist Snap, Nose Slipstream, and Guard Self-Traps.", 'Ball control', [
        ['softMaxClosing', 'Soft Touch max closing speed', 'px/s', 360, 0, 1500, "Highest closing speed that still blends into a Soft Touch cushion."],
        ['softFullClosing', 'Soft Touch full-cushion speed', 'px/s', 280, 0, 1500, "Closing speed at or below which Soft Touch reaches its softest bounce."],
        ['softBounce', 'Soft Touch minimum bounce', '×', .10, 0, 1, "Ball rebound coefficient on a full Soft Touch."],
        ['cradleMinOmega', 'Cradle Cut minimum spin', 'rad/s', 4, 0, 24, "Minimum skater spin needed to hook the ball with a Cradle Cut."],
        ['cradleMinGlance', 'Cradle Cut minimum glance ratio', '×', .20, 0, 3, "Minimum tangent-to-normal speed ratio for a glancing Cradle Cut."],
        ['cradleMaxNormal', 'Cradle Cut max normal speed', 'px/s', 420, 0, 1500, "Highest head-on impact speed that can still trigger a Cradle Cut."],
        ['cradleBounceScale', 'Cradle Cut bounce scale', '×', .25, 0, 1, "How much a full Cradle Cut softens the normal bounce off the ball."],
        ['cradleSpinShare', 'Cradle Cut same-sign spin share', '×', .78, 0, 1.5, "Share of the skater’s spin transferred as same-sign curve on a Cradle Cut."],
        ['cradleSpinKeep', 'Cradle Cut skater spin retention', '×', .92, 0, 1, "Share of skater spin kept through a Cradle Cut."],
        ['cradleTangential', 'Cradle Cut flank carry match', '×', .62, 0, 1, "How strongly a Cradle Cut matches the ball’s flank speed to the skater."],
        ['wakeMaxGap', 'Nose Slipstream max gap', 'px', 54, 0, 200, "How close the striker must stay behind the ball for Nose Slipstream toe-drag."],
        ['wakeMaxSpeed', 'Nose Slipstream max ball speed', 'px/s', 380, 0, 1500, "Highest ball speed where Nose Slipstream keeps the ball from out-coasting its carrier."],
        ['wakeDrag', 'Nose Slipstream drag multiplier', '×', 1.5, 0, 5, "How strongly Nose Slipstream matches the ball’s braking to its carrier."],
        ['selfTrapMinSpeed', 'Self-Trap minimum speed', 'px/s', 40, 0, 1500, "Minimum ball or closing speed for Guard to dead-stop your own rolling ball."],
        ['selfTrapKeep', 'Self-Trap retained motion', '×', .10, 0, 1, "Share of speed and spin kept after a Guard Self-Trap."],
        ['pocketMaxGap', 'Pocket possession max gap', 'px', 24, 0, 96, "How close an uncontested slow ball must be at launch for Pocket Orbit or Wrist Snap.", 5, {}],
        ['orbitTicks', 'Pocket Orbit duration', 'ticks', 240, 0, 480, "How long a soft launch rolls and tethers a pocketed ball around the skater.", 5, { kind: 'int', show: tickDisplay }],
        ['orbitRate', 'Pocket Orbit roll rate', '×', 8.5, 0, 30, "How quickly a pocketed ball rolls around the skater’s circumference toward the target angle.", 5, {}],
        ['orbitHipDeg', 'Spin hip-tuck angle', '°', 78, 0, 135, "How far full launch spin offsets a carried ball onto the skater’s left or right hip.", 5, {}],
        ['wristPowerMin', 'Wrist Snap minimum power', '×', .50, .10, 1, "Launch power threshold separating Soft Touch / Pocket Orbit from a crisp Wrist Snap release.", 5, {}],
        ['wristMaxDeg', 'Wrist Snap max steer angle', '°', 55, 0, 80, "Base angle cone within which a hard launch from close possession steers the shot along the aim arrow.", 5, {}],
        ['wallSnap', 'Wall Give-and-Go self-Snap', '', true, null, null, "Lets an ubu Snap-redirect its own fast pass after a clean bounce off the boards or goalposts.", 6, {}]
      ], 4],
      ['crease', "Penalizes defenders who crowd their own goal for too long.", 'Fouls', [
        ['allowance', 'Defenders allowed in own crease', 'ubus', 1, 0, 8, "The usual number of defenders allowed in front of their goal. Nearby attackers can raise it."], ['penaltyTurns', 'Crease penalty duration', 'turns', 1, 1, 12, "How many turns a defender sits out after a crease penalty."],
        ['attackZone', 'Attacker allowance zone depth', 'px', 120, 0, 300, "How close attackers must be to the goal to allow extra defenders in the crease."]
      ]],
      ['corner', "Calls a faceoff when the ball stays in the same corner too long.", 'Fouls', [
        ['stallTurns', 'Turns allowed in one corner', 'turns', 2, 1, 25, "How many turns the ball can stay in one corner before a faceoff is called."], ['exit', 'Corner escape allowance', 'px', 45, 0, 200, "How far the ball has to leave the corner before the warning clears."],
        ['penaltyTurns', 'Corner penalty duration', 'turns', 1, 1, 12, "How many turns an ubu sits out for a corner penalty."]
      ]],
      ['delay', "Calls delay of game when nobody plays the ball for too many turns.", 'Fouls', [
        ['stallTurns', 'Turns the ball can sit', 'turns', 3, 1, 25, "How many turns in a row the ball can end without moving more than its own width before delay of game is called."],
        ['penaltyTurns', 'Delay of game penalty duration', 'turns', 1, 1, 12, "How many turns an ubu sits out for delay of game."]
      ], 7]
    ].flatMap(([key, help, group, values, since = 3]) => [
      toggle(`mechanics.${key}.enabled`, group, `Enable ${key === 'iron' ? 'Iron saves' : key === 'dribble' ? 'ball control' : key === 'delay' ? 'delay of game' : key}`, { help, standard: { [since]: true } }),
      ...values.map(([k, label, unit, value, min, max, h, fieldSince = since, extra = null]) =>
        typeof value === 'boolean'
          ? toggle(`mechanics.${key}.${k}`, group, label, { when: { [`mechanics.${key}.enabled`]: true }, help: h, standard: { [fieldSince]: value }, ...extra })
          : number(`mechanics.${key}.${k}`, group, label, unit, value, min, max, { when: { [`mechanics.${key}.enabled`]: true }, help: h, standard: { [fieldSince]: value }, ...extra }))
    ]),
    ...tuningFields('mechanics.saves', 'Guard and Iron saves', [
      ['range', 'Save credit range from goal', 'px', 300, 1, 900, "How close a stop needs to be to the goal to count as a save."], ['ticks', 'Save flight horizon', 'ticks', 240, 1, 720, "How far ahead the game looks to decide whether a stopped shot would have gone in."]
    ]),
    toggle('mechanics.spinStrike.enabled', 'Contact', 'Enable spin strikes', {
      help: 'Lets a spinning ubu put extra spin or speed on the ball when it strikes.'
    }),
    ...tuningFields('balance.size', 'Stat balance', [
      ['launch', 'Size launch exponent', '×', -.16, -2, 2, "How much size affects launch speed. Lower values favor smaller ubus."], ['agility', 'Size agility exponent', '×', -.45, -2, 2, "How much size affects steering and turning. Lower values favor smaller ubus."],
      ['strike', 'Size strike exponent', '×', -.5, -2, 2, "How much size affects close-range strikes. Lower values favor smaller ubus."], ['boards', 'Size board bounce exponent', '×', -.4, -2, 2, "How much size affects bounce off the boards. Lower values favor smaller ubus."]
    ]),
    ...tuningFields('balance.iceBite', 'Stat balance', [
      ['impulseExp', 'Impulse stat exponent', '×', .55, 0, 2, "How strongly the Impulse stat affects launch speed."], ['gripLaunchExp', 'Grip launch exponent', '×', .18, 0, 2, "How strongly Grip affects launch speed."],
      ['gripCutExp', 'Grip re-steer exponent', '×', .35, 0, 2, "How much Grip helps an ubu change direction when it launches while already sliding."]
    ]),
    ...tuningFields('balance.carveDrive', 'Stat balance', [
      ['boost', 'Carve Drive launch boost', '×', .20, 0, 2, "How much extra launch speed an ubu can get from a strong spinning launch."], ['threshold', 'Carve Drive stat threshold', '×', 1, 0, 3, "How good an ubu’s spin and curve stats must be to earn the Carve Drive boost."]
    ]),
    ...tuningFields('balance.trueGlide', 'Stat balance', [['involuntaryCurve', 'Involuntary curve share', '×', .55, 0, 1, "How much an ubu curves from spin it picked up without aiming for it."]]),
    ...tuningFields('balance.temperedShot', 'Stat balance', [
      ['powerExp', 'Shot power exponent', '×', .75, 0, 2, "How strongly the Power stat affects ordinary shots."], ['firePowerExp', 'Fire shot power exponent', '×', .5, 0, 2, "How strongly the shooter’s Power stat affects a fireball’s impact."]
    ]),
    ...tuningFields('balance.sweetSpot', 'Stat balance', [['pokeTipMin', 'Tip contact minimum strength', '×', .86, 0, 1, "The least power a hit made with the outer tip of an ubu’s reach can have."]]),
    ...tuningFields('balance.boardSpring', 'Stat balance', [
      ['wallUbuRestitution', 'Ubu board restitution', '×', .66, 0, 1, "How strongly ubus bounce off the side and end boards."], ['rimRedirect', 'Rim energy redirect', '×', .45, 0, 1, "How much speed from a corner bounce is redirected along the boards."]
    ])
  ].map(f => Object.freeze({ ...f, path: Object.freeze(f.key.split('.')) })));
  const FIELD = Object.freeze(Object.fromEntries(FIELDS.map(f => [f.key, f])));
  const GROUPS = Object.freeze([...new Set(FIELDS.map(f => f.group))]);

  // Derived team ranges and ball index for a match. Derived once per ruleset or body array so
  // asymmetric rosters (e.g. 1v8 vs 8v1, both 10 bodies) never infer side from total length.
  function layoutFromCounts(leftCount = 3, rightCount = 3) {
    const n0 = Number.isInteger(leftCount) && leftCount >= MIN_TEAM_SIZE && leftCount <= MAX_TEAM_SIZE ? leftCount : 3;
    const n1 = Number.isInteger(rightCount) && rightCount >= MIN_TEAM_SIZE && rightCount <= MAX_TEAM_SIZE ? rightCount : 3;
    const skaters = n0 + n1;
    return Object.freeze({
      counts: Object.freeze([n0, n1]),
      starts: Object.freeze([0, n0]),
      ends: Object.freeze([n0, skaters]),
      skaters,
      ball: skaters,
      total: skaters + 1,
      standard: n0 === 3 && n1 === 3
    });
  }
  const LAYOUT_3V3 = layoutFromCounts(3, 3);
  const layoutCache = new WeakMap();
  function rosterLayout(rules) {
    if (!rules?.settings?.roster) return LAYOUT_3V3;
    let layout = layoutCache.get(rules);
    if (!layout) {
      const r = rules.settings.roster;
      layout = (r.left.count === 3 && r.right.count === 3) ? LAYOUT_3V3 : layoutFromCounts(r.left.count, r.right.count);
      layoutCache.set(rules, layout);
    }
    return layout;
  }
  function layoutFromBodies(bodies) {
    if (!Array.isArray(bodies) || !bodies.length) return LAYOUT_3V3;
    if (bodies.length === 7 && bodies[6].team === -1 && bodies[0].team === 0 && bodies[2].team === 0 && bodies[3].team === 1 && bodies[5].team === 1) return LAYOUT_3V3;
    let n0 = 0, n1 = 0;
    for (let i = 0; i < bodies.length; i++) {
      if (bodies[i].team === 0) n0++;
      else if (bodies[i].team === 1) n1++;
    }
    return layoutFromCounts(n0 || 3, n1 || 3);
  }
  function teamOf(layout, index) {
    return index >= 0 && index < layout.starts[1] ? 0 : (index >= layout.starts[1] && index < layout.ball ? 1 : -1);
  }
  function slotOf(layout, index) {
    return index >= 0 && index < layout.starts[1] ? index : (index >= layout.starts[1] && index < layout.ball ? index - layout.starts[1] : -1);
  }

  function rinkGeometry(settings) {
    const r = settings.rink, left = 60, top = 60, right = left + r.width, bottom = top + r.height;
    const cx = left + r.width / 2, cy = top + r.height / 2;
    const goals = [settings.goals.left, settings.goals.right].map(g => ({
      top: cy + g.offset - g.width / 2, bottom: cy + g.offset + g.width / 2,
      mid: cy + g.offset, depth: g.depth, crease: g.crease
    }));
    const net = Math.max(60, goals[0].depth + 22, goals[1].depth + 22);
    const fw = Math.max(r.width + 2 * net, (r.height + 120) * 5 / 3);
    const frame = { x: cx - fw / 2, y: cy - fw * 3 / 10, w: fw, h: fw * 3 / 5 };
    return { left, right, top, bottom, width: r.width, height: r.height, corner: r.corner, cx, cy, goals, frame };
  }
  // Canonical automatic kickoff templates as [fractionOfHalfWidthFromCentre, fractionOfHalfHeightOr'goal'].
  // 3 ubus uses the exact Standard formula to keep 3v3 bit-identical.
  const FORMATION_TEMPLATES = Object.freeze({
    1: [[0.50, 'goal']],
    2: [[320 / 440, 'goal'], [160 / 440, 0]],
    4: [[0.74, 'goal'], [0.45, -0.52], [0.45, 0.52], [0.24, 0]],
    5: [[0.76, 'goal'], [0.52, -0.50], [0.52, 0.50], [0.24, -0.38], [0.24, 0.38]],
    6: [[0.78, 'goal'], [0.54, -0.48], [0.54, 0.48], [0.25, -0.62], [0.22, 0], [0.25, 0.62]],
    7: [[0.78, 'goal'], [0.54, -0.60], [0.54, 0], [0.54, 0.60], [0.24, -0.58], [0.22, 0], [0.24, 0.58]],
    8: [[0.78, 'goal'], [0.58, -0.58], [0.58, 0.58], [0.40, -0.26], [0.40, 0.26], [0.22, -0.62], [0.20, 0], [0.22, 0.62]]
  });

  function clampFormationSpot(rink, team, x, y, r, pad = 0, ballRadius = BALL_RADIUS) {
    const minX = (team === 0 ? rink.left : rink.cx) + r + pad;
    const maxX = (team === 0 ? rink.cx : rink.right) - r - pad;
    const minY = rink.top + r + pad, maxY = rink.bottom - r - pad;
    if (minX > maxX || minY > maxY) return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    let px = Math.max(minX, Math.min(maxX, x));
    let py = Math.max(minY, Math.min(maxY, y));
    // Project inside rounded corners.
    const c = rink.corner;
    if (c > 0) {
      const ccx = px < rink.left + c ? rink.left + c : (px > rink.right - c ? rink.right - c : NaN);
      const ccy = py < rink.top + c ? rink.top + c : (py > rink.bottom - c ? rink.bottom - c : NaN);
      if (ccx === ccx && ccy === ccy) {
        const dx = px - ccx, dy = py - ccy, d = Math.hypot(dx, dy), lim = Math.max(0, c - r - pad);
        if (d > lim) {
          if (d > 1e-9 && lim > 0) { px = ccx + (dx / d) * lim; py = ccy + (dy / d) * lim; }
          else { px = ccx; py = ccy; }
        }
      }
    }
    // Keep clear of the centre ball.
    const minBall = r + ballRadius + pad;
    const bdx = px - rink.cx, bdy = py - rink.cy, bd = Math.hypot(bdx, bdy);
    if (bd < minBall) {
      if (bd > 1e-9) {
        px = rink.cx + (bdx / bd) * minBall;
        py = rink.cy + (bdy / bd) * minBall;
      } else {
        px = team === 0 ? rink.cx - minBall : rink.cx + minBall;
      }
      px = Math.max(minX, Math.min(maxX, px));
      py = Math.max(minY, Math.min(maxY, py));
      if (Math.hypot(px - rink.cx, py - rink.cy) < minBall) {
        const dy2 = (py - rink.cy) * (py - rink.cy);
        const needX = Math.sqrt(Math.max(0, minBall * minBall - dy2));
        px = team === 0 ? Math.max(minX, rink.cx - needX) : Math.min(maxX, rink.cx + needX);
      }
    }
    // Final corner projection in case ball push moved near a corner.
    if (c > 0) {
      const ccx = px < rink.left + c ? rink.left + c : (px > rink.right - c ? rink.right - c : NaN);
      const ccy = py < rink.top + c ? rink.top + c : (py > rink.bottom - c ? rink.bottom - c : NaN);
      if (ccx === ccx && ccy === ccy) {
        const dx = px - ccx, dy = py - ccy, d = Math.hypot(dx, dy), lim = Math.max(0, c - r - pad);
        if (d > lim && d > 1e-9) { px = ccx + (dx / d) * lim; py = ccy + (dy / d) * lim; }
      }
    }
    return { x: px, y: py };
  }

  function validateFormation(rink, team, count, spots, radii = null, { ballRadius = BALL_RADIUS, gap = 0 } = {}) {
    const out = [];
    if (!Array.isArray(spots) || spots.length !== count) {
      return { ok: false, problems: [{ reason: `Expected ${count} kickoff ${count === 1 ? 'spot' : 'spots'}.` }] };
    }
    const rad = i => (radii && Number.isFinite(radii[i]) && radii[i] > 0 ? radii[i] : UBU_RADIUS);
    for (let i = 0; i < count; i++) {
      const p = spots[i], r = rad(i);
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        out.push({ slot: i, reason: 'Invalid kickoff position.' }); continue;
      }
      if (team === 0 ? p.x + r > rink.cx + EPS : p.x - r < rink.cx - EPS) {
        out.push({ slot: i, reason: 'Crosses the centre line.' });
      }
      if (p.x < rink.left + r - EPS || p.x > rink.right - r + EPS || p.y < rink.top + r - EPS || p.y > rink.bottom - r + EPS) {
        out.push({ slot: i, reason: 'Overlaps the boards.' });
      } else if (rink.corner > 0) {
        const ccx = p.x < rink.left + rink.corner ? rink.left + rink.corner : (p.x > rink.right - rink.corner ? rink.right - rink.corner : NaN);
        const ccy = p.y < rink.top + rink.corner ? rink.top + rink.corner : (p.y > rink.bottom - rink.corner ? rink.bottom - rink.corner : NaN);
        if (ccx === ccx && ccy === ccy) {
          const lim = rink.corner - r;
          if (lim < -EPS || Math.hypot(p.x - ccx, p.y - ccy) > lim + EPS) out.push({ slot: i, reason: 'Overlaps a rounded corner.' });
        }
      }
      if (Math.hypot(p.x - rink.cx, p.y - rink.cy) < r + ballRadius - EPS) {
        out.push({ slot: i, reason: 'Too close to the centre ball.' });
      }
    }
    for (let i = 0; i < count; i++) {
      const a = spots[i], ra = rad(i);
      if (!a || !Number.isFinite(a.x) || !Number.isFinite(a.y)) continue;
      for (let j = i + 1; j < count; j++) {
        const b = spots[j], rb = rad(j);
        if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
        if (Math.hypot(a.x - b.x, a.y - b.y) < ra + rb + gap - EPS) {
          out.push({ slot: i, other: j, reason: 'Two ubus overlap.' });
        }
      }
    }
    return { ok: out.length === 0, problems: out };
  }

  function relaxFormation(rink, team, initial, radii, pad, ballRadius) {
    const count = initial.length;
    const rad = i => (radii && Number.isFinite(radii[i]) && radii[i] > 0 ? radii[i] : UBU_RADIUS);
    const pts = initial.map((p, i) => clampFormationSpot(rink, team, p.x, p.y, rad(i), pad, ballRadius));
    for (let iter = 0; iter < 160; iter++) {
      let moved = false;
      for (let i = 0; i < count; i++) {
        for (let j = i + 1; j < count; j++) {
          const dx = pts[j].x - pts[i].x, dy = pts[j].y - pts[i].y;
          const minDist = rad(i) + rad(j) + pad;
          const d = Math.hypot(dx, dy);
          if (d < minDist) {
            const push = (minDist - d) * 0.52;
            const nx = d > 1e-6 ? dx / d : ((i + j) % 2 ? 0 : (team === 0 ? -1 : 1));
            const ny = d > 1e-6 ? dy / d : ((i + j) % 2 ? 1 : 0);
            pts[i].x -= nx * push; pts[i].y -= ny * push;
            pts[j].x += nx * push; pts[j].y += ny * push;
            moved = true;
          }
        }
      }
      for (let i = 0; i < count; i++) {
        const c = clampFormationSpot(rink, team, pts[i].x, pts[i].y, rad(i), pad, ballRadius);
        if (Math.abs(c.x - pts[i].x) > 1e-6 || Math.abs(c.y - pts[i].y) > 1e-6) moved = true;
        pts[i] = c;
      }
      if (!moved && validateFormation(rink, team, count, pts, radii, { ballRadius }).ok) return pts;
    }
    return validateFormation(rink, team, count, pts, radii, { ballRadius }).ok ? pts : null;
  }

  function autoFormation(rink, team, count = 3, radii = null, { ballRadius = BALL_RADIUS } = {}) {
    const hw = (rink.right - rink.left) / 2, hh = (rink.bottom - rink.top) / 2;
    const dir = team === 0 ? -1 : 1, goalY = rink.goals[team].mid;
    let raw;
    if (count === 3) {
      const spanX = (rink.right - rink.left) / 880, spanY = (rink.bottom - rink.top) / 480;
      raw = [
        { x: rink.cx + dir * 320 * spanX, y: goalY },
        { x: rink.cx + dir * 190 * spanX, y: rink.cy - 120 * spanY },
        { x: rink.cx + dir * 190 * spanX, y: rink.cy + 120 * spanY }
      ];
    } else {
      const tpl = FORMATION_TEMPLATES[count];
      if (!tpl) return null;
      raw = tpl.map(([fx, fy]) => ({
        x: rink.cx + dir * fx * hw,
        y: fy === 'goal' ? goalY : rink.cy + fy * hh
      }));
    }
    if (validateFormation(rink, team, count, raw, radii, { ballRadius }).ok) return raw;
    // Try relaxing the canonical template first (preferring 2 px clearance, falling back to 0.25 px).
    for (const pad of [2, 0.25, 0]) {
      const relaxed = relaxFormation(rink, team, raw, radii, pad, ballRadius);
      if (relaxed) return relaxed;
    }
    // Try deterministic grid/staggered packings for unusual rink aspect ratios or large ubus.
    const xStart = team === 0 ? rink.left : rink.cx;
    for (let cols = 1; cols <= count; cols++) {
      const rows = Math.ceil(count / cols);
      for (const stagger of [0, 0.5]) {
        const seed = [];
        for (let k = 0; k < count; k++) {
          const col = Math.floor(k / rows), inCol = Math.min(rows, count - col * rows), row = k % rows;
          const fx = (col + 0.5) / cols;
          const x = team === 0 ? xStart + fx * hw : rink.right - fx * hw;
          const fy = (row + 0.5 + (col % 2 ? stagger * 0.25 : 0)) / Math.max(1, inCol);
          const y = rink.top + Math.min(0.95, Math.max(0.05, fy)) * (rink.bottom - rink.top);
          seed.push({ x, y });
        }
        for (const pad of [1, 0]) {
          const packed = relaxFormation(rink, team, seed, radii, pad, ballRadius);
          if (packed) return packed;
        }
      }
    }
    return null;
  }

  function formationSpots(rink, team, count = 3, manualFormation = null, radii = null, options) {
    if (Array.isArray(manualFormation) && manualFormation.length === count) {
      return manualFormation.map(p => ({ x: p.x, y: p.y }));
    }
    return autoFormation(rink, team, count, radii, options);
  }

  // Combinations no single range can refuse, each naming the settings involved, so an editor can
  // explain the problem at those controls.
  function problems(settings, { radii = null } = {}) {
    const out = [], r = settings.rink, half = r.height / 2;
    const ballRadius = settings.ball?.radius ?? BALL_RADIUS, ubuRadius = settings.ubu?.radius ?? UBU_RADIUS;
    const v = settings.victory;
    if (v.goals === null && v.time == null && v.turns == null) {
      out.push({ keys: ['victory.goals', 'victory.time', 'victory.turns'], message: 'Enable at least one way for the match to end.' });
    }
    const mechanics = settings.mechanics;
    if (mechanics?.fire.enabled && mechanics.fire.driveMin >= mechanics?.fire.driveMax) out.push({
      keys: ['mechanics.fire.driveMin', 'mechanics.fire.driveMax'], message: 'Full hot drive speed must exceed the minimum.'
    });
    const cornersBad = r.corner * 2 > r.width || r.corner * 2 > r.height;
    if (cornersBad) out.push({ keys: ['rink.corner', 'rink.width', 'rink.height'], message: 'The corners are too big for the rink.' });
    for (const end of ['left', 'right']) {
      const g = settings.goals[end], name = `The ${end} goal`;
      if (Math.abs(g.offset) + g.width / 2 > half - r.corner) {
        out.push({ keys: [`goals.${end}.width`, `goals.${end}.offset`, 'rink.height', 'rink.corner'], message: `${name} must sit on the straight end boards: narrow it, move it toward the middle, or make the corners smaller.` });
      }
      if (g.width < 2 * ballRadius + 4) out.push({ keys: [`goals.${end}.width`, 'ball.radius'], message: `${name} is too narrow for the ball.` });
      if (g.crease > r.width / 2 - 40) out.push({ keys: [`goals.${end}.crease`, 'rink.width'], message: `${name}'s crease reaches the middle of the rink.` });
    }
    if (!cornersBad && settings.roster) {
      const rink = rinkGeometry(settings);
      for (const [team, end] of [[0, 'left'], [1, 'right']]) {
        const side = settings.roster[end], teamRadii = radii ? radii[team] : Array(side.count).fill(ubuRadius);
        const label = end === 'left' ? 'The left team' : 'The right team';
        if (side.formation !== null) {
          if (side.formation.length !== side.count) {
            out.push({ keys: [`roster.${end}.formation`, `roster.${end}.count`], message: `${label} formation must place ${side.count} ${side.count === 1 ? 'ubu' : 'ubus'}.` });
          } else {
            const check = validateFormation(rink, team, side.count, side.formation, teamRadii, { ballRadius });
            if (!check.ok) {
              out.push({ keys: [`roster.${end}.formation`, `roster.${end}.count`, 'rink.width', 'rink.height', 'rink.corner'], message: `${label} formation is not legal: ${check.problems[0].reason}` });
            }
          }
        } else if (!autoFormation(rink, team, side.count, teamRadii, { ballRadius })) {
          out.push({ keys: [`roster.${end}.count`, 'rink.width', 'rink.height', 'rink.corner'], message: `${label} (${side.count} ${side.count === 1 ? 'ubu' : 'ubus'}) cannot fit legally in its half of this rink.` });
        }
      }
    }
    return out;
  }

  function fail(why = 'These rules are not valid.') { throw new Error(why); }
  function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype; }
  function freezeDeep(value) {
    if (value && typeof value === 'object') { for (const k of Object.keys(value)) freezeDeep(value[k]); Object.freeze(value); }
    return value;
  }
  function get(settings, key) { let v = settings; for (const p of FIELD[key].path) v = v?.[p]; return v; }
  function put(settings, path, value) {
    let at = settings;
    for (let i = 0; i < path.length - 1; i++) at = at[path[i]] ??= {};
    at[path[path.length - 1]] = value;
  }
  function standardValue(field, version) {
    let best = null;
    for (const v of Object.keys(field.standard)) if (+v <= version && (best === null || +v > best)) best = +v;
    if (best === null) fail('These rules need a newer version of ububall.');
    return field.standard[best];
  }
  function checkVersion(version) {
    if (!Number.isInteger(version) || version < 1) fail();
    if (version > DEFAULTS) fail('These rules are from a newer version of ububall.');
  }
  // The complete standard settings of a defaults version.
  const defaultsCache = new Map();
  function defaults(version = DEFAULTS) {
    checkVersion(version);
    if (!defaultsCache.has(version)) {
      const settings = {};
      for (const f of FIELDS) if (available(f, version)) put(settings, f.path, standardValue(f, version));
      defaultsCache.set(version, freezeDeep(settings));
    }
    return defaultsCache.get(version);
  }
  function available(f, version) { return Object.keys(f.standard).some(v => +v <= version); }
  function validValue(f, v, version) {
    if (v === null) return Boolean(f.nullable) && version >= (f.nullSince ?? 1);
    if (f.kind === 'bool') return typeof v === 'boolean';
    if (f.kind === 'choice') return f.choices.includes(v);
    if (f.kind === 'formation') {
      if (!Array.isArray(v) || v.length < MIN_TEAM_SIZE || v.length > MAX_TEAM_SIZE) return false;
      return v.every(p => isRecord(p) && Object.keys(p).length === 2 && Number.isFinite(p.x) && Number.isFinite(p.y));
    }
    return (f.kind === 'int' || f.unit === 'ticks' || f.unit === 'ubus' || f.unit === 'turns' ? Number.isInteger(v) : Number.isFinite(v)) && v >= f.min && v <= f.max;
  }
  function normalizeValue(f, v) {
    if (f.kind === 'formation' && Array.isArray(v)) {
      return v.map(p => ({ x: p.x || 0, y: p.y || 0 }));
    }
    return v;
  }
  function sameValue(a, b) {
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
      return a.length === b.length && a.every((p, i) => p.x === b[i].x && p.y === b[i].y);
    }
    return false;
  }
  // Settings for a defaults version: missing values take that version's standard ones, unknown
  // keys and out-of-range values are refused. Returns frozen effective rules.
  // Every prefix of a field's key is a group of settings; anything else in a rules object is unknown.
  const BRANCHES = new Set(FIELDS.flatMap(f => f.path.slice(0, -1).map((_, i) => f.path.slice(0, i + 1).join('.'))));
  function checkKeys(values, prefix) {
    if (!isRecord(values)) fail();
    for (const k of Object.keys(values)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (BRANCHES.has(key)) checkKeys(values[k], key);
      else if (!Object.hasOwn(FIELD, key)) fail();
    }
  }
  function given(settings, path) {
    let at = settings;
    for (const p of path) { if (!isRecord(at) || !Object.hasOwn(at, p)) return undefined; at = at[p]; }
    return at;
  }
  function resolve({ defaults: version = DEFAULTS, settings = {} } = {}) {
    checkVersion(version);
    checkKeys(settings, '');
    const out = {};
    for (const f of FIELDS) {
      const value = given(settings, f.path);
      if (!available(f, version)) { if (value !== undefined) fail(); continue; }
      const v = value === undefined ? standardValue(f, version) : value;
      if (!validValue(f, v, version)) fail(`${f.label} is out of range.`);
      put(out, f.path, normalizeValue(f, v));
    }
    const found = problems(out);
    if (found.length) fail(found[0].message);
    return freezeDeep({ defaults: version, settings: out });
  }
  // The physics world the rules play on (ububall-physics.js `forWorld`): left end first.
  function world(rules) {
    const s = rules.settings, end = g => ({ width: g.width, offset: g.offset, depth: g.depth, crease: g.crease });
    return { width: s.rink.width, height: s.rink.height, corner: s.rink.corner, goals: [end(s.goals.left), end(s.goals.right)],
      ballFriction: s.ice.ballFriction, ubuFriction: s.ice.ubuFriction / 100,
      tuning: Object.fromEntries(FIELDS.filter(f => /^(ball|ubu|contact|surfaces|mechanics|balance|supers|stats)\./.test(f.key) &&
        !['supers.enabled', 'stats.mode'].includes(f.key) && get(s, f.key) !== undefined && get(s, f.key) !== standardValue(f, DEFAULTS))
        .map(f => [f.key, get(s, f.key)])) };
  }

  // Built-in rulesets: stable ids, display names and their changes from the standard game.
  // Classic, Pulse and Blitz combine as the match modes always have.
  const PARTS = Object.freeze({
    classic: { name: 'Classic', settings: { stats: { mode: 'equal' }, supers: { enabled: false } } },
    pulse: { name: 'Pulse', settings: { turn: { end: 'time', ticks: 240 } } },
    blitz: { name: 'Blitz', settings: { planning: { milliseconds: 5000 } } }
  });
  const BUILT_INS = Object.freeze(Array.from({ length: 8 }, (_, n) => {
    const parts = Object.keys(PARTS).filter((p, i) => n >> i & 1);
    const settings = {};
    for (const p of parts) for (const [g, values] of Object.entries(PARTS[p].settings)) Object.assign(settings[g] ??= {}, values);
    return freezeDeep({ id: parts.join('-') || 'standard', name: parts.map(p => PARTS[p].name).join(' + ') || 'Standard ububall', defaults: DEFAULTS, settings });
  }));
  const builtInCache = new Map();
  function builtIn(id) {
    if (!builtInCache.has(id)) {
      const entry = BUILT_INS.find(b => b.id === id);
      if (!entry) fail('Unknown rules.');
      builtInCache.set(id, resolve(entry));
    }
    return builtInCache.get(id);
  }

  // The four rink sizes New match offers. Goals grow with the rink because a crowded rink barely scores
  // otherwise (docs/ububall.md, Rink sizes); Standard is the standard game's own rink and goals.
  const RINK_SIZES = freezeDeep({
    small: { name: 'Small', rink: { width: 660, height: 360, corner: 75 }, goal: { width: 110, crease: 65 }, goals: 5 },
    standard: { name: 'Standard', rink: { width: 880, height: 480, corner: 100 }, goal: { width: 140, crease: 80 }, goals: 5 },
    large: { name: 'Large', rink: { width: 1100, height: 600, corner: 125 }, goal: { width: 300, crease: 160 }, goals: 3 },
    huge: { name: 'Huge', rink: { width: 1320, height: 720, corner: 150 }, goal: { width: 400, crease: 210 }, goals: 3 }
  });
  // The size Auto picks for the bigger team.
  const rinkSizeFor = count => count <= 2 ? 'small' : count <= 4 ? 'standard' : count <= 6 ? 'large' : 'huge';
  // A built-in ruleset played with these team sizes on this rink. Throws if the teams cannot fit.
  function sized(mode, { left = 3, right = 3, size = 'auto', goals = null } = {}) {
    const id = size === 'auto' ? rinkSizeFor(Math.max(left, right)) : size, chosen = RINK_SIZES[id], base = builtIn(mode);
    if (!chosen) fail('Unknown rink size.');
    const settings = structuredClone(base.settings);
    settings.roster.left = { count: left, formation: null };
    settings.roster.right = { count: right, formation: null };
    Object.assign(settings.rink, chosen.rink);
    for (const end of [settings.goals.left, settings.goals.right]) Object.assign(end, chosen.goal);
    settings.victory.goals = goals ?? chosen.goals;
    const rules = resolve({ defaults: base.defaults, settings });
    return same(rules, base) ? base : rules;
  }
  // What sized() was given for these rules, or null for any other rules.
  function sizedOf(rules) {
    const { roster, rink, victory } = rules.settings;
    const size = Object.keys(RINK_SIZES).find(id => RINK_SIZES[id].rink.width === rink.width && RINK_SIZES[id].rink.height === rink.height);
    if (!size || roster.left.formation || roster.right.formation) return null;
    const asked = { left: roster.left.count, right: roster.right.count, size, goals: victory.goals };
    const mode = BUILT_INS.find(b => { try { return same(sized(b.id, asked), rules); } catch { return false; } })?.id;
    return mode ? { mode, ...asked } : null;
  }
  // The same rules with other team sizes; kickoff spots go back to automatic when a team's size changes.
  function withRoster(rules, left, right) {
    const settings = structuredClone(rules.settings), side = (s, count) => s.count === count ? s : { count, formation: null };
    settings.roster.left = side(settings.roster.left, left);
    settings.roster.right = side(settings.roster.right, right);
    return resolve({ defaults: rules.defaults, settings });
  }

  // The settings that differ from the standard game of the rules' own defaults version, by
  // effective value, so a setting changed and reset again is unchanged.
  function changes(rules) {
    const base = defaults(rules.defaults), out = [];
    for (const f of FIELDS) {
      const standard = get(base, f.key), actual = get(rules.settings, f.key);
      if (!sameValue(standard, actual)) out.push({ key: f.key, group: f.group, label: f.label, standard, actual });
    }
    return out;
  }
  // Whether two rulesets play the same game, whatever defaults version each was written against.
  function same(a, b) {
    const effective = (rules, f) => {
      const value = get(rules.settings, f.key);
      return value === undefined ? standardValue(f, DEFAULTS) : value;
    };
    return FIELDS.every(f => sameValue(effective(a, f), effective(b, f)));
  }

  // Standalone rules file: UTF-8 JSON with the complete effective settings, so it plays the same
  // after built-ins or defaults change.
  function toFile(rules, name = null) {
    const r = resolve(rules);
    return JSON.stringify({ type: 'ububall-rules', format: FORMAT, defaults: r.defaults, name: cleanName(name), settings: r.settings }, null, 2) + '\n';
  }
  function cleanName(name) {
    if (name === null || name === undefined) return null;
    if (typeof name !== 'string') fail();
    const t = name.normalize('NFC').replace(/\s+/g, ' ').trim();
    return t ? [...t].slice(0, MAX_NAME).join('') : null;
  }
  function fromFile(text) {
    if (typeof text !== 'string' || text.length > MAX_FILE_LENGTH) fail('This is not a rules file.');
    let data;
    try { data = JSON.parse(text); } catch { fail('This is not a rules file.'); }
    if (!isRecord(data) || data.type !== 'ububall-rules') fail('This is not a rules file.');
    if (!Number.isInteger(data.format) || data.format > FORMAT) fail('These rules are from a newer version of ububall.');
    if (data.format !== FORMAT) fail();
    for (const k of Object.keys(data)) if (!['type', 'format', 'defaults', 'name', 'settings'].includes(k)) fail();
    return { name: cleanName(data.name), rules: resolve({ defaults: data.defaults, settings: data.settings }) };
  }

  const CODE_PREFIX_V1 = 'r1.';
  const CODE_PREFIX = 'r2.';
  const MAX_CODE_LENGTH = 4096;
  function bytesToBase64Url(bytes) {
    if (typeof Buffer === 'function') return Buffer.from(bytes).toString('base64url');
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function base64UrlToBytes(b64) {
    if (!/^[A-Za-z0-9_-]*$/.test(b64)) fail('This is not a valid rules code.');
    if (typeof Buffer === 'function') return new Uint8Array(Buffer.from(b64, 'base64url'));
    const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  const FIELD_INDEX = Object.fromEntries(FIELDS.map((f, i) => [f.key, i]));
  function writeVarint(out, n) {
    let v = n;
    while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v = Math.floor(v / 128); }
    out.push(v & 0x7f);
  }
  function readVarint(bytes, state) {
    let result = 0, mult = 1;
    for (let i = 0; i < 6; i++) {
      if (state.at >= bytes.length) fail('This is not a valid rules code.');
      const b = bytes[state.at++];
      result += (b & 0x7f) * mult;
      if (!(b & 0x80)) return result;
      mult *= 128;
    }
    fail('This is not a valid rules code.');
  }
  const zigzagEncode = n => n >= 0 ? n * 2 : (-n) * 2 - 1;
  const zigzagDecode = u => (u % 2 === 0) ? u / 2 : -((u + 1) / 2);
  const f64Buf = new ArrayBuffer(8), f64View = new DataView(f64Buf), f64Bytes = new Uint8Array(f64Buf);
  function writeFloat64(out, n) {
    f64View.setFloat64(0, n, false);
    for (let i = 0; i < 8; i++) out.push(f64Bytes[i]);
  }
  function readFloat64(bytes, state) {
    if (state.at + 8 > bytes.length) fail('This is not a valid rules code.');
    for (let i = 0; i < 8; i++) f64Bytes[i] = bytes[state.at++];
    return f64View.getFloat64(0, false);
  }
  function setDotted(settings, key, value) {
    const parts = key.split('.');
    let cur = settings;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!isRecord(cur[parts[i]])) cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
  }
  // Compact URL-safe binary rules code (r2.): sparse schema-indexed diff in base64url.
  function encodeCode(rules, name = null) {
    const r = resolve(rules);
    const diff = changes(r);
    const clean = cleanName(name);
    const nameBytes = clean ? new TextEncoder().encode(clean) : new Uint8Array(0);
    const out = [];
    writeVarint(out, r.defaults);
    writeVarint(out, nameBytes.length);
    for (let i = 0; i < nameBytes.length; i++) out.push(nameBytes[i]);
    writeVarint(out, diff.length);
    for (const c of diff) {
      const f = FIELD[c.key], v = c.actual;
      writeVarint(out, FIELD_INDEX[c.key]);
      if (f.kind === 'bool') {
        out.push(v === null ? 2 : v ? 1 : 0);
      } else if (f.kind === 'choice') {
        out.push(v === null ? 0 : f.choices.indexOf(v) + 1);
      } else if (f.kind === 'int') {
        if (f.nullable) writeVarint(out, v === null ? 0 : zigzagEncode(v) + 1);
        else writeVarint(out, zigzagEncode(v));
      } else if (f.kind === 'number') {
        if (v === null) {
          out.push(0);
        } else if (Number.isSafeInteger(v) && Math.abs(v) <= 0x1fffffff) {
          out.push(1); writeVarint(out, zigzagEncode(v));
        } else {
          const scaled = Math.round(v * 100);
          if (Math.abs(scaled) <= 0x1fffffff && scaled / 100 === v) {
            out.push(2); writeVarint(out, zigzagEncode(scaled));
          } else {
            out.push(3); writeFloat64(out, v);
          }
        }
      } else if (f.kind === 'formation') {
        if (v === null) {
          out.push(0);
        } else {
          const intSpots = v.every(p => Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.x <= 65535 && p.y >= 0 && p.y <= 65535);
          out.push(v.length, intSpots ? 1 : 0);
          for (const p of v) {
            if (intSpots) { out.push(p.x >> 8, p.x & 255, p.y >> 8, p.y & 255); }
            else { writeFloat64(out, p.x); writeFloat64(out, p.y); }
          }
        }
      }
    }
    return CODE_PREFIX + bytesToBase64Url(new Uint8Array(out));
  }
  function decodeCodeV1(b64) {
    let data;
    try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(base64UrlToBytes(b64))); }
    catch { fail('This is not a valid rules code.'); }
    if (!isRecord(data)) fail('This is not a valid rules code.');
    for (const k of Object.keys(data)) if (!['d', 'n', 's'].includes(k)) fail('This is not a valid rules code.');
    if (!Number.isInteger(data.d) || data.d < 1) fail('This is not a valid rules code.');
    if (data.d > DEFAULTS) fail('These rules are from a newer version of ububall.');
    const settings = {};
    if (data.s !== undefined) {
      if (!isRecord(data.s)) fail('This is not a valid rules code.');
      for (const [key, value] of Object.entries(data.s)) {
        if (!Object.hasOwn(FIELD, key)) fail('This is not a valid rules code.');
        setDotted(settings, key, value);
      }
    }
    const rules = resolve({ defaults: data.d, settings });
    if (problems(rules.settings).length) fail('These rules have invalid settings.');
    return { name: cleanName(data.n), rules };
  }
  function decodeCode(code) {
    if (typeof code !== 'string' || code.length > MAX_CODE_LENGTH) fail('This is not a valid rules code.');
    if (code.startsWith(CODE_PREFIX_V1)) return decodeCodeV1(code.slice(CODE_PREFIX_V1.length));
    if (!code.startsWith(CODE_PREFIX)) fail('This is not a valid rules code.');
    const bytes = base64UrlToBytes(code.slice(CODE_PREFIX.length));
    const state = { at: 0 };
    const d = readVarint(bytes, state);
    if (!Number.isInteger(d) || d < 1) fail('This is not a valid rules code.');
    if (d > DEFAULTS) fail('These rules are from a newer version of ububall.');
    const nameLen = readVarint(bytes, state);
    if (nameLen > 240 || state.at + nameLen > bytes.length) fail('This is not a valid rules code.');
    let name = null;
    if (nameLen > 0) {
      try { name = cleanName(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(state.at, state.at + nameLen))); }
      catch { fail('This is not a valid rules code.'); }
      state.at += nameLen;
    }
    const count = readVarint(bytes, state);
    if (count > FIELDS.length) fail('This is not a valid rules code.');
    const seen = new Set(), settings = {};
    for (let i = 0; i < count; i++) {
      const idx = readVarint(bytes, state);
      if (idx < 0 || idx >= FIELDS.length || seen.has(idx)) fail('This is not a valid rules code.');
      seen.add(idx);
      const f = FIELDS[idx];
      let val;
      if (f.kind === 'bool') {
        if (state.at >= bytes.length) fail('This is not a valid rules code.');
        const b = bytes[state.at++];
        if (b > 2) fail('This is not a valid rules code.');
        val = b === 2 ? null : b === 1;
      } else if (f.kind === 'choice') {
        if (state.at >= bytes.length) fail('This is not a valid rules code.');
        const b = bytes[state.at++];
        if (b === 0) val = null;
        else if (b <= f.choices.length) val = f.choices[b - 1];
        else fail('This is not a valid rules code.');
      } else if (f.kind === 'int') {
        const u = readVarint(bytes, state);
        val = f.nullable ? (u === 0 ? null : zigzagDecode(u - 1)) : zigzagDecode(u);
      } else if (f.kind === 'number') {
        if (state.at >= bytes.length) fail('This is not a valid rules code.');
        const tag = bytes[state.at++];
        if (tag === 0) val = null;
        else if (tag === 1) val = zigzagDecode(readVarint(bytes, state));
        else if (tag === 2) val = zigzagDecode(readVarint(bytes, state)) / 100;
        else if (tag === 3) val = readFloat64(bytes, state);
        else fail('This is not a valid rules code.');
      } else if (f.kind === 'formation') {
        if (state.at >= bytes.length) fail('This is not a valid rules code.');
        const len = bytes[state.at++];
        if (len === 0) {
          val = null;
        } else {
          if (len > MAX_TEAM_SIZE || state.at >= bytes.length) fail('This is not a valid rules code.');
          const intSpots = bytes[state.at++];
          if (intSpots !== 0 && intSpots !== 1) fail('This is not a valid rules code.');
          val = [];
          for (let j = 0; j < len; j++) {
            if (intSpots) {
              if (state.at + 4 > bytes.length) fail('This is not a valid rules code.');
              const x = (bytes[state.at++] << 8) | bytes[state.at++];
              const y = (bytes[state.at++] << 8) | bytes[state.at++];
              val.push({ x, y });
            } else {
              val.push({ x: readFloat64(bytes, state), y: readFloat64(bytes, state) });
            }
          }
        }
      }
      setDotted(settings, f.key, val);
    }
    if (state.at !== bytes.length) fail('This is not a valid rules code.');
    const rules = resolve({ defaults: d, settings });
    if (problems(rules.settings).length) fail('These rules have invalid settings.');
    return { name, rules };
  }

  const api = Object.freeze({ RINK_SIZES, rinkSizeFor, sized, sizedOf, withRoster, FORMAT, DEFAULTS, MAX_FILE_LENGTH, MAX_CODE_LENGTH, MAX_NAME, MIN_TEAM_SIZE, MAX_TEAM_SIZE, BALL_RADIUS, UBU_RADIUS, FIELDS, FIELD, GROUPS, BUILT_INS, LAYOUT_3V3, layoutFromCounts, rosterLayout, layoutFromBodies, teamOf, slotOf, rinkGeometry, clampFormationSpot, validateFormation, autoFormation, formationSpots, defaults, resolve, problems, world, builtIn, get, changes, same, sameValue, toFile, fromFile, encodeCode, decodeCode });
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ububallRules = api;
})(globalThis);
