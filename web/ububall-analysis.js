'use strict';
/* What happened in a match, read from its tally or its recording. The result poster, the newspaper, the wall of replays and
   the replay theater all tell a match from here. Nothing in it draws, or touches the rink or the match in play. */
const ububallAnalysis = (() => {
  const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  const lower = text => text[0].toLowerCase() + text.slice(1);
  const modeLabel = name => (name || 'Standard').replace(/ ububall| rules| · .*/g, '');
  function goalLabel(rules) {
    const goals = ububallMatch.goalsToWin(rules);
    return goals ? (ububallMatch.victoryActive(rules) ? 'Target ' : 'First to ') + goals : '';
  }

  // ---- Who played well. `t` is a tally or a recording's stats, both in the order the ubus are shown. ----
  const rating = (t, i) => t.goals[i] * 3 + t.assists[i] * 2 + t.saves[i] * 2 + (t.bigSaves?.[i] || 0) + (t.checks?.[i] || 0) * .5 + ((t.topShot ?? t.topSpeed)?.[i] || 0) / 10000;
  function matchMvp(t) {
    let mvp = null, best = 0;
    for (let i = 0; i < (t.goals?.length || 0); i++) if (rating(t, i) > best) { best = rating(t, i); mvp = i; }
    return best > 0 ? mvp : null;
  }
  // The best of one side, first.
  function lineup(t, side, counts) {
    const from = side ? counts[0] : 0;
    return Array.from({ length: counts[side] }, (_, i) => from + i).sort((a, b) => rating(t, b) - rating(t, a) || a - b);
  }
  function facts(t, i) {
    const line = [['goals', 'goal'], ['assists', 'assist'], ['saves', 'save'], ['checks', 'check']].filter(([key]) => t[key]?.[i]).map(([key, unit]) => plural(t[key][i], unit));
    return line.length ? line : ['Top shot ' + Math.round((t.topShot ?? t.topSpeed)?.[i] || 0)];
  }
  // Each award goes to whoever leads it alone, and an ubu has one at most. The MVP's comes first.
  function awards(t, mvp) {
    const won = new Map(mvp == null ? [] : [[mvp, 'MVP']]);
    for (const [key, title, min] of [['saves', 'Brick wall', 2], ['goals', 'Sharpshooter', 2], ['assists', 'Playmaker', 2], ['checks', 'Enforcer', 3], ['topShot', 'Cannon', 840]]) {
      const values = t[key] || (key === 'topShot' && t.topSpeed) || [], high = Math.max(...values), i = values.indexOf(high);
      if (high >= min && i === values.lastIndexOf(high) && !won.has(i)) won.set(i, title);
    }
    return won;
  }

  // ---- The plays ----
  const eventKey = e => [e.turnIndex, e.tick, e.type, e.actor, e.target].join('/');
  const inView = (replay, pair) => replay.seat ? [pair[1], pair[0]] : [...pair];
  // The score a recording ends on.
  function endScores(replay) {
    const last = replay.turns.at(-1), scores = [...(replay.final?.scores || last.scores)];
    if (!replay.final && last.goal) scores[last.goal.team]++;
    return inView(replay, scores);
  }
  const winnerOf = replay => replay.final?.winner == null ? null : replay.final.winner ^ (replay.seat || 0);

  // Goals, saves and shots off the post, newest first, with the score after each.
  function keyPlays(replay, stats, winner = winnerOf(replay)) {
    const events = stats.events.filter(e => e.type === 'Goal' || e.type === 'Save' || (e.type === 'Shot' && e.outcome === 'Post'));
    const plays = events.map(e => {
      const scores = inView(replay, replay.turns[e.turnIndex].scores);
      let title = e.label || e.type;
      if (e.type === 'Goal') {
        scores[e.team]++;
        title = scores[0] === scores[1] ? 'Equalizer' : scores[0] + scores[1] === 1 ? 'Opening goal' : 'Goal';
        if (e.actor == null) title = 'Own goal';
      } else if (e.type === 'Shot') title = 'Off the post';
      return { e, title, scores };
    });
    // Reaching the target ends the match immediately. At a time or turn cap the deciding goal is the one beyond the other
    // side's final total.
    if (winner != null) {
      const ending = replay.turns.at(-1), decisive = ending.goal && ending.goal.team === (winner ^ replay.seat) ? ending : null;
      const last = plays.find(({ e }) => e.type === 'Goal' && e.team === winner &&
        (decisive ? e.turnIndex === replay.turns.length - 1 : e.score === replay.final?.scores[(1 - winner) ^ replay.seat] + 1));
      if (last) last.title = 'Winning goal';
    }
    const end = replay.turns.at(-1);
    if (!end.goal && !plays.some(p => p.e.turnIndex === replay.turns.length - 1)) {
      plays.push({ title: replay.final ? 'Final play' : 'Latest turn', scores: inView(replay, end.scores), e: { type: 'End', turn: end.turn, turnIndex: replay.turns.length - 1,
        actor: null, team: null, tick: stats.trails.at(-1).endTick } });
    }
    return plays.reverse();
  }
  // One ubu's: the key ones, and its assists, checks and saved shots.
  function ubuPlays(replay, stats, plays, i) {
    const own = plays.filter(p => p.e.actor === i), team = i < stats.counts[0] ? 0 : 1;
    for (const e of stats.events) {
      const title = e.actor !== i ? null : e.type === 'Assist' ? 'Assist' : e.type === 'Check' ? 'Check' : e.type === 'Shot' && e.outcome === 'Saved' ? 'Shot saved' : null;
      if (!title) continue;
      const scores = inView(replay, replay.turns[e.turnIndex].scores);
      if (e.type === 'Assist') scores[team]++;
      own.push({ e, title, scores });
    }
    return own.sort((a, b) => b.e.tick - a.e.tick);
  }
  // Who else was in it: who set up a goal, or whose shot was saved.
  function partners(stats) {
    const assists = new Map(), shooters = new Map();
    for (const e of stats.events) {
      if (e.type === 'Assist') assists.set(e.tick, e.actor);
      if (e.type === 'Shot' && e.path) shooters.set(e.path.to.tick, e.actor);
    }
    return e => (e.type === 'Goal' ? assists.get(e.tick) : e.type === 'Save' ? shooters.get(e.tick) : e.target) ?? null;
  }
  // Where to start watching a play: up to three seconds before it, but never before its kickoff.
  function leadIn(replay, trails, e) {
    const round = ububallReplay.roundRange(replay, e.turnIndex)[0];
    let first = e.turnIndex;
    const start = Math.max(trails[round].startTick, e.tick - Math.round(3 / ububallPhysics.DT));
    while (first > round && trails[first].startTick > start) first--;
    return { first, start };
  }
  // A clip has whole turns, from where a play starts being worth watching.
  function clipOf(replay, stats, { e, title }) {
    return ububallReplay.clip(replay, leadIn(replay, stats.trails, e).first, e.turnIndex, title + ' · Turn ' + e.turn);
  }

  // ---- In words ----
  // A goal by the way it went in, when it had one: "Winning goal" and a fireball make a winning fireball.
  function playName({ e, title }) {
    const how = e.type === 'Goal' && ububallPresentation.GOAL_WORDS[e.label];
    if (!how || /goal$/i.test(how)) return title;
    return /goal$/i.test(title) ? title.replace(/goal$/i, title.length > 4 ? lower(how) : how) : title + ', ' + lower(how);
  }
  // How a finished match ended, past the score.
  function ending({ rules, scores, winner, deficit, clock, turns, overtime }) {
    const flags = [], { time, turns: cap } = rules.settings.victory;
    if (overtime === 'sudden-death') flags.push('Sudden death');
    else if (overtime === 'margin') flags.push('Overtime');
    if (winner != null) {
      if (deficit >= 3) flags.push(deficit + '-goal comeback');
      if (!scores[1 - winner]) flags.push('Shutout');
    }
    if (time != null && clock >= time) flags.push('Time limit');
    else if (cap != null && turns >= cap) flags.push('Turn limit');
    return flags;
  }
  // The same from a recording alone. The deficit is the furthest behind that the winner had been.
  function deficitOf({ turns, final }) {
    return final?.winner == null ? 0 : Math.max(0, ...turns.map(t => t.scores[1 - final.winner] - t.scores[final.winner]));
  }
  function endingOf(replay) {
    const { turns, final, rules } = replay, last = turns.at(-1);
    return final ? ending({ rules, scores: final.scores, winner: final.winner, turns: turns.length, clock: (last.progress?.clock ?? 0) + last.ticks, overtime: last.progress?.overtime, deficit: deficitOf(replay) }) : [];
  }
  // The newspaper's headline. `names` are the sides', and a side called You is written to.
  function headline({ names, scores, winner, final, t, counts, entries, deficit = 0, plays = [] }) {
    const say = (side, you, they) => names[side] === 'You' ? 'You ' + you : names[side] + ' ' + they;
    const high = Math.max(...scores), board = high + '–' + Math.min(...scores), name = i => entries[i].model.parts.fullName;
    if (!final) return !high ? 'No goals yet' : scores[0] === scores[1] ? 'Level at ' + board : say(Number(scores[1] > scores[0]), 'lead ', 'leads ') + board;
    if (winner == null) return high ? 'All square at ' + board : 'Nobody scores';
    if (deficit >= 3) return say(winner, 'come', 'comes') + ' back from ' + deficit + ' down';
    const side = lineup(t, winner, counts), top = key => side.reduce((a, b) => t[key][b] > t[key][a] ? b : a), scorer = top('goals'), goals = t.goals[scorer];
    if (goals > 2 || (goals === 2 && high === 2)) return name(scorer) + ' scores ' + (goals === high && goals === 2 ? 'both' : COUNT[goals] ?? goals);
    if (!scores[1 - winner]) return names[1 - winner] === 'You' ? names[winner] + ' shuts you out' : say(winner, 'shut out ', 'shuts out ') + names[1 - winner];
    const keeper = top('saves');
    if (t.saves[keeper] > 3) return name(keeper) + ' makes ' + (COUNT[t.saves[keeper]] ?? t.saves[keeper]) + ' saves';
    const last = plays.find(p => p.title === 'Winning goal');
    if (last?.e.actor != null) return name(last.e.actor) + ' wins it on turn ' + last.e.turn;
    return say(winner, 'win ', 'wins ') + board;
  }

  return { plural, modeLabel, goalLabel, matchMvp, lineup, facts, awards, eventKey, inView, endScores, winnerOf, keyPlays, ubuPlays, partners, leadIn, clipOf, playName, ending, deficitOf, endingOf, headline };
})();
