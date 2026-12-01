/* Versioned match rulesets: one schema for defaults, validation, editor labels and rules files. See docs/rules-file.md. */
(function(root) {
  'use strict';
  // FORMAT is the rules file layout. DEFAULTS names the standard value of every setting: bump it
  // when a setting is added or its standard value changes, recording the new value against the new
  // version so older rules keep resolving to what they meant.
  const FORMAT = 1, DEFAULTS = 2;
  const MAX_FILE_LENGTH = 16384, MAX_NAME = 60;
  const MIN_TEAM_SIZE = 1, MAX_TEAM_SIZE = 8;
  const BALL_RADIUS = 18, UBU_RADIUS = 25, EPS = 1e-6;

  // Every setting, in editor order. `standard` maps a defaults version to the value from that
  // version on. `when` names the setting value that makes this one apply. For editors: `show` is
  // the unit and scale a value is shown in, `onValue` the value a nullable setting takes when
  // switched on, and `end` / `team` name the goal a setting belongs to and the team defending it.
  const FIELDS = Object.freeze([
    { key: 'victory.goals', group: 'Clock and victory', label: 'Goals to win', unit: 'goals', kind: 'int', min: 1, max: 25, basic: true,
      standard: { 1: 5 }, help: 'The first team to this many goals wins.' },
    { key: 'planning.milliseconds', group: 'Clock and victory', label: 'Planning clock', unit: 'ms', kind: 'int', min: 1000, max: 600000, step: 500, nullable: true, nullLabel: 'Untimed', onValue: 30000, show: { unit: 's', scale: 1 / 1000 }, basic: true,
      standard: { 1: null }, help: 'Time each player has to plan a turn. CPUs are not timed.' },
    { key: 'turn.end', group: 'Clock and victory', label: 'Turn ends', kind: 'choice', choices: ['settle', 'time'], choiceLabels: { settle: 'When the ice settles', time: 'After a set time' }, basic: true,
      standard: { 1: 'settle' }, help: 'A timed turn stops after its simulation time and carries all motion into the next turn.' },
    { key: 'turn.ticks', group: 'Clock and victory', label: 'Simulation time', unit: 'ticks', kind: 'int', min: 24, max: 2880, step: 24, when: { 'turn.end': 'time' }, show: { unit: 's', scale: 1 / 240 }, basic: true,
      standard: { 1: 240 }, help: 'Simulated time per turn, in 1/240 s ticks.' },
    { key: 'stats.mode', group: 'Collectible stats', label: 'Stats', kind: 'choice', choices: ['dna', 'equal'], choiceLabels: { dna: 'From DNA', equal: 'Equalized' }, basic: true,
      standard: { 1: 'dna' }, help: 'Equalized plays every ubu with standard stats, keeping looks and voices.' },
    { key: 'supers.enabled', group: 'Supers', label: 'Supers', kind: 'bool', basic: true,
      standard: { 1: true }, help: 'Off removes the meter and every super.' },
    ...['left', 'right'].flatMap((end, team) => {
      const where = `${end[0].toUpperCase()}${end.slice(1)} team`;
      return [
        { key: `roster.${end}.count`, group: 'Rosters and kickoff', end, team, label: `${where} ubus`, unit: 'ubus', kind: 'int', min: MIN_TEAM_SIZE, max: MAX_TEAM_SIZE, step: 1, basic: true,
          standard: { 1: 3 }, help: `Number of ubus fielded by the ${end} team.` },
        { key: `roster.${end}.formation`, group: 'Rosters and kickoff', end, team, label: `${where} formation`, kind: 'formation', nullable: true, nullLabel: 'Automatic', basic: true,
          standard: { 1: null }, help: `Kickoff spots in rink coordinates for the ${end} team, or automatic.` }
      ];
    }),
    { key: 'rink.width', group: 'Rink', label: 'Width', unit: 'px', kind: 'int', min: 440, max: 1760, step: 10, basic: true,
      standard: { 1: 880 }, help: 'Playable length between the end boards. Ubus and the ball keep their size.' },
    { key: 'rink.height', group: 'Rink', label: 'Height', unit: 'px', kind: 'int', min: 240, max: 960, step: 10, basic: true,
      standard: { 1: 480 }, help: 'Playable width between the side boards.' },
    { key: 'rink.corner', group: 'Rink', label: 'Corner radius', unit: 'px', kind: 'int', min: 0, max: 480, step: 5, basic: true,
      standard: { 1: 100 }, help: 'Radius of the rounded corners.' },
    ...['left', 'right'].flatMap((end, team) => {
      const where = `${end[0].toUpperCase()}${end.slice(1)} goal`;
      return [
        { key: `goals.${end}.width`, group: 'Goals', end, team, label: `${where} opening`, unit: 'px', kind: 'int', min: 40, max: 960, step: 2, basic: true,
          standard: { 1: 140 }, help: 'Distance between the posts.' },
        { key: `goals.${end}.offset`, group: 'Goals', end, team, label: `${where} position`, unit: 'px', kind: 'int', min: -480, max: 480, step: 2, basic: true,
          standard: { 1: 0 }, help: 'How far the goal sits from the middle of its end boards; positive is toward the bottom.' },
        { key: `goals.${end}.depth`, group: 'Goals', end, team, label: `${where} depth`, unit: 'px', kind: 'int', min: 20, max: 120, step: 1,
          standard: { 1: 38 }, help: 'Depth of the net behind the goal line.' },
        { key: `goals.${end}.crease`, group: 'Goals', end, team, label: `${where} crease`, unit: 'px', kind: 'int', min: 40, max: 300, step: 2,
          standard: { 1: 80 }, help: 'Radius of the crease in front of the goal, where defenders may not camp.' }
      ];
    }),
    { key: 'ice.ballFriction', group: 'Ball and ice', label: 'Ball friction', unit: 'px/s²', kind: 'int', min: 0, max: 400, step: 5, basic: true,
      standard: { 1: 85 }, help: 'How quickly the ice slows the ball.' },
    { key: 'ice.ubuFriction', group: 'Ball and ice', label: 'Ubu friction', unit: '%', kind: 'int', min: 25, max: 400, step: 5, basic: true,
      standard: { 1: 100 }, help: 'How quickly the ice slows ubus, as a share of the standard game.' }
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

  function formationSpots(rink, team, count = 3, manualFormation = null, radii = null) {
    if (Array.isArray(manualFormation) && manualFormation.length === count) {
      return manualFormation.map(p => ({ x: p.x, y: p.y }));
    }
    return autoFormation(rink, team, count, radii);
  }

  // Combinations no single range can refuse, each naming the settings involved, so an editor can
  // explain the problem at those controls.
  function problems(settings, { radii = null } = {}) {
    const out = [], r = settings.rink, half = r.height / 2;
    const cornersBad = r.corner * 2 > r.width || r.corner * 2 > r.height;
    if (cornersBad) out.push({ keys: ['rink.corner', 'rink.width', 'rink.height'], message: 'The corners are too big for the rink.' });
    for (const end of ['left', 'right']) {
      const g = settings.goals[end], name = `The ${end} goal`;
      if (Math.abs(g.offset) + g.width / 2 > half - r.corner) {
        out.push({ keys: [`goals.${end}.width`, `goals.${end}.offset`, 'rink.height', 'rink.corner'], message: `${name} must sit on the straight end boards: narrow it, move it toward the middle, or make the corners smaller.` });
      }
      if (g.width < 2 * BALL_RADIUS + 4) out.push({ keys: [`goals.${end}.width`], message: `${name} is too narrow for the ball.` });
      if (g.crease > r.width / 2 - 40) out.push({ keys: [`goals.${end}.crease`, 'rink.width'], message: `${name}'s crease reaches the middle of the rink.` });
    }
    if (!cornersBad && settings.roster) {
      const rink = rinkGeometry(settings);
      for (const [team, end] of [[0, 'left'], [1, 'right']]) {
        const side = settings.roster[end], teamRadii = radii ? radii[team] : null;
        const label = end === 'left' ? 'The left team' : 'The right team';
        if (side.formation !== null) {
          if (side.formation.length !== side.count) {
            out.push({ keys: [`roster.${end}.formation`, `roster.${end}.count`], message: `${label} formation must place ${side.count} ${side.count === 1 ? 'ubu' : 'ubus'}.` });
          } else {
            const check = validateFormation(rink, team, side.count, side.formation, teamRadii);
            if (!check.ok) {
              out.push({ keys: [`roster.${end}.formation`, `roster.${end}.count`, 'rink.width', 'rink.height', 'rink.corner'], message: `${label} formation is not legal: ${check.problems[0].reason}` });
            }
          }
        } else if (!autoFormation(rink, team, side.count, teamRadii)) {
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
      for (const f of FIELDS) put(settings, f.path, standardValue(f, version));
      defaultsCache.set(version, freezeDeep(settings));
    }
    return defaultsCache.get(version);
  }
  function validValue(f, v) {
    if (v === null) return Boolean(f.nullable);
    if (f.kind === 'bool') return typeof v === 'boolean';
    if (f.kind === 'choice') return f.choices.includes(v);
    if (f.kind === 'formation') {
      if (!Array.isArray(v) || v.length < MIN_TEAM_SIZE || v.length > MAX_TEAM_SIZE) return false;
      return v.every(p => isRecord(p) && Object.keys(p).length === 2 && Number.isFinite(p.x) && Number.isFinite(p.y));
    }
    return Number.isInteger(v) && v >= f.min && v <= f.max;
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
      else if (!FIELD[key]) fail();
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
      const v = value === undefined ? standardValue(f, version) : value;
      if (!validValue(f, v)) fail(`${f.label} is out of range.`);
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
      ballFriction: s.ice.ballFriction, ubuFriction: s.ice.ubuFriction / 100 };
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
  function same(a, b) { return FIELDS.every(f => sameValue(get(a.settings, f.key), get(b.settings, f.key))); }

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

  const api = Object.freeze({ FORMAT, DEFAULTS, MAX_FILE_LENGTH, MAX_NAME, MIN_TEAM_SIZE, MAX_TEAM_SIZE, BALL_RADIUS, UBU_RADIUS, FIELDS, FIELD, GROUPS, BUILT_INS, LAYOUT_3V3, layoutFromCounts, rosterLayout, layoutFromBodies, teamOf, slotOf, rinkGeometry, clampFormationSpot, validateFormation, autoFormation, formationSpots, defaults, resolve, problems, world, builtIn, get, changes, same, sameValue, toFile, fromFile });
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ububallRules = api;
})(globalThis);
