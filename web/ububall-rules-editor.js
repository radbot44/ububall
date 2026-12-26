'use strict';
/* Custom rules (docs/rink-stage.md, decision 26): a ruleset, edited setting by setting from the rules schema
   (shared/ububall-rules.js). This has the rules being edited, a tab for each part of the game with a row for each setting,
   and saved presets. The rink they are drawn on is the real one: ububall-blueprint.js measures it and takes the drags.
   Every setting is marked, counted and reset against a base, the Classic, Pulse and Blitz rules turned on beside Custom. */
globalThis.ububallRulesEditor = (() => {
  // Each tab's groups of settings: the first lies open and the others fold. `more` folds the first one's finer settings
  // too, under that name. Groups no tab names are fine tuning.
  const TABS = [
    { name: 'Victory', groups: ['Clock and victory'] },
    { name: 'Stats', groups: ['Ubu stats', 'Stat balance'] },
    { name: 'Supers', groups: ['Supers', 'Stalwart', 'Knockout', 'Sticky', 'Cannonball', 'Magnet', 'Colossus', 'Shockwave', 'Ghost'], more: 'Meter' },
    { name: 'Rosters', groups: ['Rosters and kickoff'] },
    { name: 'Rink', groups: ['Rink'] },
    { name: 'Goals', groups: ['Goals'] },
    { name: 'Ball', groups: ['Ball and ice', 'Ball control'], more: 'Physics' },
    { name: 'Fine tuning', groups: [] }
  ];
  // How far one press of − or + goes, for whole numbers with too many steps to go one at a time. The rest get a slider.
  const NUDGE = { 'victory.time': 2400, 'victory.turns': 1, 'planning.milliseconds': 5000, 'turn.ticks': 24, 'rink.width': 20, 'rink.height': 20, 'rink.corner': 5,
    'goal.width': 10, 'goal.offset': 10, 'goal.depth': 2, 'goal.crease': 5, 'ice.ballFriction': 5, 'ice.ubuFriction': 5 };
  const FEW_STEPS = 40, PRESETS = 'ububall-local-rules', upper = text => text[0].toUpperCase() + text.slice(1);

  function create({ $, Rules, getRadii, getBase, onChange }) {
    const { icon, dropdown, confirm, ask, helpTooltip } = gameUi;
    const node = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids.filter(kid => kid != null)); return el; };
    // linked: one goal setup at both ends. sameTeams: one roster and (mirrored) formation for both teams.
    let version = Rules.DEFAULTS, settings = structuredClone(Rules.defaults()), name = null, linked = true, sameTeams = true, view = null, blocked = '';

    // ---- The rules ----
    const isGoalEnd = (f, end) => f.group === 'Goals' && f.end === end;
    const isTeamEnd = (f, end) => f.group === 'Rosters and kickoff' && f.end === end;
    const get = key => Rules.get(settings, key), baseValue = key => Rules.get(getBase().rules.settings, key);
    const same = f => Rules.sameValue(get(f.key), baseValue(f.key));
    // A formation seen from the other end: reflected across the centre line.
    const mirror = spots => {
      if (!Array.isArray(spots)) return spots;
      const { cx } = Rules.rinkGeometry(settings);
      return spots.map(p => ({ x: 2 * cx - p.x, y: p.y }));
    };
    function set(key, value) {
      const { path } = Rules.FIELD[key];
      let at = settings;
      for (const part of path.slice(0, -1)) at = at[part];
      at[path.at(-1)] = value;
      if (linked && key.startsWith('goals.left.')) set(key.replace('goals.left.', 'goals.right.'), value);
      for (const side of ['left', 'right']) {
        const r = settings.roster[side];
        if (key === `roster.${side}.count` && r.formation && r.formation.length !== value) r.formation = null;
      }
      if (sameTeams && (key.startsWith('roster.left.') || key === 'rink.width')) mirrorTeams(0);
    }
    const reset = f => set(f.key, structuredClone(baseValue(f.key)));
    // Copies one team's roster to the other: team 0 copies left to right, team 1 right to left.
    function mirrorTeams(from) {
      const [src, dst] = from === 0 ? ['left', 'right'] : ['right', 'left'];
      settings.roster[dst].count = settings.roster[src].count;
      settings.roster[dst].formation = mirror(settings.roster[src].formation);
    }
    const applies = f => (!f.requires || get(f.requires) != null) && (!f.when || Object.entries(f.when).every(([k, v]) => get(k) === v));
    // The settings on show: not what another turned off, nor an end that copies the other.
    const counted = f => applies(f) && !(linked && isGoalEnd(f, 'right')) && !(sameTeams && isTeamEnd(f, 'right'));
    const changes = () => Rules.FIELDS.filter(f => counted(f) && !same(f));

    const radiiNow = () => getRadii(settings);
    const problemsNow = () => Rules.problems(settings, { radii: radiiNow() });
    // Edits stop at the edge of what is legal: a change that would add a problem the rules did not already have is refused,
    // and a number moves only as far toward its target as stays legal. `blocked` is what stopped the last one.
    function tryEdit(change) {
      const before = new Set(problemsNow().map(p => p.message)), saved = structuredClone(settings);
      change();
      const added = problemsNow().find(p => !before.has(p.message));
      if (!added) return true;
      settings = saved;
      blocked = added.message;
      return false;
    }
    const integral = f => f.kind === 'int' || ['ticks', 'ubus', 'turns'].includes(f.unit);
    const clamp = (f, v) => Math.min(f.max, Math.max(f.min, v));
    function setLegal(f, target) {
      const from = get(f.key), step = integral(f) ? f.step || 1 : (f.max - f.min) / 1000;
      // Describe the setting that survived the edit, not a problem with a discarded draft.
      const limited = () => `${label(f)} limited to ${format(f, get(f.key))}`;
      const outside = target < f.min || target > f.max;
      blocked = '';
      if (typeof target === 'number') target = clamp(f, integral(f) ? Math.round(target / step) * step : target);
      if (target === from || tryEdit(() => set(f.key, target))) {
        if (outside) blocked = limited();
        return;
      }
      if (from === null || typeof target !== 'number') return;
      // The furthest legal value between the current one and the target, in the setting's own steps.
      const dir = Math.sign(target - from);
      let lo = 0, hi = Math.round(Math.abs(target - from) / step);
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1, saved = structuredClone(settings);
        if (tryEdit(() => set(f.key, clamp(f, from + dir * mid * step)))) { lo = mid; settings = saved; } else hi = mid;
      }
      if (lo) tryEdit(() => set(f.key, clamp(f, from + dir * lo * step)));
      blocked = limited();
    }

    // ---- How a setting reads ----
    const scaleOf = f => f.show?.scale ?? 1;
    const shown = (f, v) => Number((v * scaleOf(f)).toFixed(f.show ? 3 : 6));
    const stored = (f, v) => integral(f) ? Math.round(v / scaleOf(f)) : v;
    // Rink distances are in internal pixels the player never sees at that size: show the number alone.
    const unitOf = f => { const unit = f.show?.unit ?? f.unit ?? ''; return /px|^(goals|ubus|turns)$/.test(unit) ? '' : unit; };
    const label = f => linked && isGoalEnd(f, 'left') ? upper(f.label.replace('Left goal ', ''))
      : sameTeams && isTeamEnd(f, 'left') ? f.label.replace('Left team ubus', 'Ubus a side').replace('Left team formation', 'Kickoff spots')
      : f.label.replace(' formation', ' kickoff spots');
    function format(f, v) {
      if (v == null) return f.nullLabel ?? 'Off';
      if (f.kind === 'bool') return v ? 'On' : 'Off';
      if (f.kind === 'choice') return f.choiceLabels?.[v] ?? String(v);
      if (f.kind === 'formation') return Array.isArray(v) ? 'Placed' : 'Automatic';
      return [Number(shown(f, v).toFixed(3)), unitOf(f)].filter(part => part !== '').join(' ');
    }

    // ---- The page: a tab for each part of the game, and its rows. Built when it first opens. ----
    // Redrawing on every step of a drag, so nothing is written that hasn't changed, and the keys are only painted again
    // (`stale`) when one of them comes, goes or changes colour.
    let stale = false;
    const write = (el, key, value) => { if (el[key] !== value) { el[key] = value; stale ||= key === 'hidden' || key === 'disabled'; } };
    const flag = (el, key, on) => { if (el.hasAttribute(key) !== Boolean(on)) el.toggleAttribute(key, Boolean(on)); };
    const say = (el, key, value) => { if (el.getAttribute(key) !== String(value)) { el.setAttribute(key, value); stale ||= key === 'aria-pressed' || key === 'aria-selected'; } };
    const word = (id, text) => { const el = $(id).querySelector('.fit') ?? $(id); if (el.textContent !== text) { el.textContent = text; stale = true; } };
    const words = text => node('span', { className: 'fit', textContent: text });
    const done = () => { refresh(); note(blocked); };
    const choose = change => { blocked = ''; tryEdit(change); done(); };
    function switchFor(text, run) {
      const el = node('button', { type: 'button', className: 'rule-switch', ariaLabel: text, onclick: run }, node('i', { className: 'switch-rail' }));
      el.setAttribute('role', 'switch');
      return el;
    }
    // Held down, a − or + keeps going, faster the longer it is held.
    function hold(button, press) {
      let timer = 0, times = 0;
      const again = () => { times++; press(times > 24 ? 5 : times > 10 ? 2 : 1, true); timer = button.disabled ? 0 : setTimeout(again, 70); };
      const stop = () => { if (!times) return; clearTimeout(timer); times = 0; done(); };
      button.addEventListener('pointerdown', event => {
        if (event.button) return;
        button.setPointerCapture(event.pointerId);
        times = 1; press(1, true); timer = setTimeout(again, 380);
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, stop);
      button.addEventListener('click', event => { if (!event.detail) { press(1, false); note(blocked); } });
    }

    // One setting: its name, its control, and what the base has once it differs, which puts it back.
    function row(f) {
      const was = node('button', { type: 'button', className: 'rule-was' }, icon('arrow-back-up'), node('span'));
      const alert = node('span', { className: 'rule-alert', ariaLabel: 'Conflicts with other settings', hidden: true }, icon('alert-triangle'));
      alert.setAttribute('role', 'img');
      const help = f.help ? node('button', { type: 'button', className: 'rule-help' }, icon('info-circle')) : null;
      if (help) helpTooltip(help, f.help);
      // The marks stay with the name's last word, however many lines it takes.
      const last = node('span', { className: 'rule-last' }, '', help, alert), title = node('span', { className: 'rule-title' }, '', last);
      const line = node('div', { className: 'rule' }, node('div', { className: 'rule-name' }, node('div', {}, title), was)), r = { f, line, paint: [] };
      line.dataset.setting = f.key;
      was.onclick = () => choose(() => reset(f));
      if (f.kind === 'bool') {
        const toggle = switchFor(f.label, () => choose(() => set(f.key, !get(f.key))));
        r.toggle = toggle; title.onclick = event => { if (!help?.contains(event.target)) toggle.click(); };
        line.append(toggle);
        r.paint.push(v => say(toggle, 'aria-checked', v));
      } else if (f.kind === 'choice' || f.kind === 'formation') {
        const picks = f.kind === 'choice' ? f.choices.map(c => [f.choiceLabels?.[c] ?? c, () => set(f.key, c), v => v === c])
          : [['Automatic', () => set(f.key, null), v => !Array.isArray(v)], ['Placed', () => { if (!Array.isArray(get(f.key))) set(f.key, spots(f.end === 'left' ? 0 : 1).map(snap)); }, v => Array.isArray(v)]];
        const keys = picks.map(([text, run]) => node('button', { type: 'button', className: 'cut-key', onclick: () => choose(run) }, words(text)));
        const group = node('div', { className: 'rule-picks' }, ...keys);
        group.setAttribute('role', 'group'); group.ariaLabel = f.label;
        line.append(group); line.classList.add('wide');
        r.paint.push(v => keys.forEach((key, i) => say(key, 'aria-pressed', picks[i][2](v))));
      } else number(f, r, line);
      r.paint.push((v, bad, baseName, std) => {
        const isSame = Rules.sameValue(v, std), name = label(f), end = name.lastIndexOf(' ') + 1;
        write(title.firstChild, 'data', name.slice(0, end)); write(last.firstChild, 'data', name.slice(end));
        if (help) say(help, 'aria-label', `About ${name}`);
        write(alert, 'hidden', !bad.has(f.key)); flag(line, 'data-bad', bad.has(f.key));
        write(was, 'hidden', isSame); flag(line, 'data-changed', !isSame);
        const text = `${baseName} ${format(f, std)}`;
        write(was.lastChild, 'textContent', text); say(was, 'aria-label', `Reset ${name} to ${text}`);
      });
      return r;
    }
    function number(f, r, line) {
      const scale = scaleOf(f), step = f.step || 1, nudge = NUDGE[f.key.replace(/^goals\.\w+/, 'goal')], keys = f.kind === 'int' && (nudge || (f.max - f.min) / step <= FEW_STEPS);
      const input = node('input', { type: 'number', className: 'rule-number', inputMode: 'decimal', min: f.min * scale, max: f.max * scale, step: 'any' });
      // As wide as its longest whole value, with room for decimals where it has any.
      input.style.setProperty('--chars', Math.max(2, ...[f.min, f.max].map(v => String(Math.round(v * scale)).length + (integral(f) && !f.show ? 0 : 3))));
      const take = (value, live) => { if (value === '' || !Number.isFinite(Number(value))) return; setLegal(f, stored(f, Number(value))); refresh(live); note(blocked); };
      input.onfocus = () => note();
      input.oninput = () => {
        const v = Number(input.value);
        if (input.value !== '' && v >= f.min * scale && v <= f.max * scale) take(input.value, true);
        else note();
      };
      input.onchange = () => {
        if (input.value === '') note(`${label(f)} restored to ${format(f, get(f.key))}`);
        else take(input.value, false);
        refresh();
      };
      input.onkeydown = event => { if (event.key === 'Enter') input.blur(); };
      const value = node('label', { className: 'rule-value' }, input, unitOf(f) ? node('small', { textContent: unitOf(f) }) : null), off = node('span', { className: 'rule-off', textContent: f.nullLabel ?? 'Off' }), set1 = node('div', { className: 'rule-set' });
      line.append(set1);
      if (f.nullable) set1.append(off);
      set1.append(value);
      let less, more, slider, toggle;
      if (keys) {
        const by = nudge ?? step, move = way => (times, live) => {
          // The next round number that way.
          const v = get(f.key), next = way > 0 ? Math.floor(v / by) * by + by : Math.ceil(v / by) * by - by;
          setLegal(f, next + way * by * (times - 1)); refresh(live); note(blocked, live);
        };
        [less, more] = [-1, 1].map(way => { const key = node('button', { type: 'button', className: 'cut-key rule-step', ariaLabel: `${way < 0 ? 'Less' : 'More'}: ${f.label}` }, icon(way < 0 ? 'minus' : 'plus')); hold(key, move(way)); return key; });
        set1.append(less, more);
      } else {
        slider = node('input', { type: 'range', className: 'game-slider', min: f.min * scale, max: f.max * scale, step: 'any' });
        slider.oninput = () => take(slider.value, true); slider.onchange = () => refresh();
        line.append(slider); line.classList.add('wide');
      }
      if (f.nullable) { toggle = switchFor(f.label, () => choose(() => set(f.key, get(f.key) == null ? f.onValue ?? f.min : null))); set1.append(toggle); }
      r.paint.push((v, bad) => {
        const on = v != null;
        if (toggle) { say(toggle, 'aria-checked', on); write(off, 'hidden', on); }
        for (const el of [value, less, more, slider]) if (el) write(el, 'hidden', !on);
        say(input, 'aria-label', label(f)); say(input, 'aria-invalid', bad.has(f.key));
        if (!on) return;
        if (less) { write(less, 'disabled', v <= f.min); write(more, 'disabled', v >= f.max); }
        if (slider) { say(slider, 'aria-label', label(f)); slider.value = v * scale; slider.style.setProperty('--fill-pct', `${(v - f.min) / (f.max - f.min) * 100}%`); }
        if (document.activeElement !== input) write(input, 'value', String(shown(f, v)));
      });
    }

    // A heading that folds its rows away. One switch that turns the whole group on and off sits on the heading.
    function section(title, fields) {
      const rows = fields.map(row), s = { rows, open: !title }, main = title && rows[0]?.f.key.endsWith('.enabled') && rows.filter(r => r.f.key.endsWith('.enabled')).length === 1 ? rows[0] : null;
      s.body = node('div', { className: 'rule-rows' }, ...rows.filter(r => r !== main).map(r => r.line));
      if (!title) { s.el = s.body; return s; }
      s.count = node('i', { className: 'rule-count' });
      s.toggle = node('button', { type: 'button', onclick: () => { note(); s.open = !s.open; paint(); } }, icon('chevron-right'), node('span', { textContent: title }), s.count);
      s.el = node('section', { className: 'rule-fold' }, node('h3', {}, s.toggle, main?.toggle), s.body);
      if (main) s.main = main;
      return s;
    }
    function build() {
      const claimed = new Set(TABS.flatMap(t => t.groups)), of = group => Rules.FIELDS.filter(f => f.group === group);
      const rest = [...new Set(Rules.FIELDS.map(f => f.group))].filter(group => !claimed.has(group)), tabs = TABS.map(({ name, groups, more }) => {
        const [first, ...others] = groups, sections = [];
        if (first) {
          const all = of(first);
          sections.push(section('', more ? all.filter(f => f.basic) : all), ...others.map(group => section(group, of(group))));
          if (more) sections.push(section(more, all.filter(f => !f.basic)));
        } else sections.push(...rest.map(group => section(group, of(group))));
        const tab = { name, sections, rows: sections.flatMap(s => s.rows), badge: node('i', { className: 'rule-count' }) };
        tab.key = node('button', { type: 'button', className: 'cut-key', onclick: () => pick(tab) }, node('span', {}, name, tab.badge));
        tab.key.setAttribute('role', 'tab'); tab.key.setAttribute('aria-controls', 'rules-list');
        return tab;
      });
      view = { tabs, tab: tabs.find(t => t.name === 'Rink'), rows: new Map(tabs.flatMap(t => t.rows.map(r => [r.f.key, { r, tab: t, section: t.sections.find(s => s.rows.includes(r)) }]))) };
      const named = Object.fromEntries(tabs.map(t => [t.name, t.sections[0].body]));
      // One goal for both ends, one lineup for both teams, and the sizes the board offers.
      const both = (text, on, run) => { const toggle = switchFor(text, run), title = node('span', { className: 'rule-title', textContent: text, onclick: () => toggle.click() }); view.links.push([toggle, on]); return node('div', { className: 'rule' }, node('div', { className: 'rule-name' }, title), toggle); };
      view.links = [];
      named.Goals.prepend(both('Same at both ends', () => linked, () => {
        linked = !linked; blocked = '';
        if (linked && !tryEdit(() => { for (const f of Rules.FIELDS) if (isGoalEnd(f, 'left')) set(f.key, get(f.key)); })) linked = false;
        done();
      }));
      named.Rosters.prepend(both('Same for both teams', () => sameTeams, () => { blocked = ''; sameTeams = !sameTeams && tryEdit(() => mirrorTeams(0)); done(); }));
      view.sizes = Object.entries(Rules.RINK_SIZES).map(([, size]) => ({ size, key: node('button', { type: 'button', className: 'cut-key', onclick: () => choose(() => {
        Object.assign(settings.rink, size.rink);
        for (const goal of [settings.goals.left, settings.goals.right]) Object.assign(goal, size.goal, Math.abs(goal.offset) + size.goal.width / 2 > size.rink.height / 2 - size.rink.corner ? { offset: 0 } : null);
        if (sameTeams) mirrorTeams(0);
      }) }, words(size.name)) }));
      named.Rink.append(node('div', { className: 'rule wide' }, node('div', { className: 'rule-picks' }, ...view.sizes.map(s => s.key))));
      named.Rosters.append(node('p', { className: 'rule-hint', textContent: 'Drag an ubu to move where it starts.' }));
      $('rules-tabs').replaceChildren(...tabs.map(t => t.key));
      $('rules-tabs').onkeydown = event => {
        const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!by) return;
        event.preventDefault();
        const next = tabs[(tabs.indexOf(view.tab) + by + tabs.length) % tabs.length];
        pick(next); next.key.focus();
      };
      pick(view.tab);
    }
    function pick(tab) {
      view.tab = tab;
      note();
      $('rules-list').replaceChildren(...tab.sections.map(s => s.el));
      $('rules-list').scrollTop = 0;
      for (const t of view.tabs) { say(t.key, 'aria-selected', t === tab); t.key.tabIndex = t === tab ? 0 : -1; }
      stale = true;
      tab.key.scrollIntoView({ block: 'nearest', inline: 'center' });
      paint();
    }
    function paint() {
      if (!view) return;
      const b = getBase(), bad = new Set(problemsNow().flatMap(p => p.keys)), all = changes(), changed = new Set(all.map(f => f.key));
      for (const tab of view.tabs) {
        const n = tab.rows.filter(r => changed.has(r.f.key)).length, broken = tab.rows.some(r => counted(r.f) && bad.has(r.f.key));
        write(tab.badge, 'textContent', broken ? '!' : n ? String(n) : '');
      }
      for (const s of view.tab.sections) {
        for (const r of s.rows) {
          const on = counted(r.f);
          write(r.line, 'hidden', !on);
          const v = get(r.f.key), std = baseValue(r.f.key);
          if (on || r === s.main) for (const part of r.paint) part(v, bad, b.name, std);
        }
        if (!s.toggle) continue;
        const n = s.rows.filter(r => changed.has(r.f.key)).length, broken = s.rows.some(r => counted(r.f) && bad.has(r.f.key)), left = s.rows.some(r => r !== s.main && counted(r.f));
        if (broken) s.open = true;
        write(s.el, 'hidden', !s.rows.some(r => counted(r.f)));
        write(s.count, 'textContent', broken ? '!' : n ? String(n) : '');
        write(s.toggle, 'disabled', !left); say(s.toggle, 'aria-expanded', s.open && left); write(s.body, 'hidden', !s.open || !left);
      }
      for (const [toggle, on] of view.links) say(toggle, 'aria-checked', on());
      for (const { size, key } of view.sizes) say(key, 'aria-pressed', ['width', 'height', 'corner'].every(k => settings.rink[k] === size.rink[k]));
      word('rules-reset-what', ' ' + view.tab.name.toLowerCase()); write($('rules-reset'), 'disabled', !view.tab.rows.some(r => changed.has(r.f.key)));
      word('rules-changes', all.length ? `${all.length} change${all.length === 1 ? '' : 's'}` : 'No changes'); write($('rules-changes'), 'disabled', !all.length);
      word('blueprint-title', name || 'Custom');
      if (stale) { stale = false; ububallPanels.refresh(); }
    }
    // `live` is a step of a drag or a held key, with more to come.
    function refresh(live = false) { paint(); onChange(problemsNow().length === 0, live === true); }
    // What to say about the last thing done, for a moment.
    let quiet = 0;
    function note(text = '', stay = false) {
      clearTimeout(quiet);
      write($('rules-note'), 'textContent', text);
      if (text && !stay) quiet = setTimeout(() => { $('rules-note').textContent = ''; }, 2200 + text.length * 45);
    }
    // Opens the tab with a setting on it. `flash` finds it in the list; a drag only marks it.
    function reveal(key, flash = false) {
      const at = view?.rows.get(key) ?? view?.rows.get(key?.replace('.right.', '.left.'));
      for (const r of view?.rows.values() ?? []) if (r !== at) flag(r.r.line, 'data-hot', false);
      if (!at) return;
      if (at.section.toggle && !at.section.open) { at.section.open = true; if (view.tab === at.tab) paint(); }
      if (view.tab !== at.tab) pick(at.tab);
      if (!flash) { flag(at.r.line, 'data-hot', true); return; }
      at.r.line.scrollIntoView({ block: 'center', behavior: 'smooth' });
      at.r.line.animate([{ backgroundColor: '#7fe6cb70' }, { backgroundColor: '#7fe6cb00' }], 1300);
    }

    // ---- What changed, and presets ----
    const item = (text, run, sprite) => node('button', { type: 'button', onclick: event => { event.target.closest('[popover]').hidePopover(); run(); } }, sprite ? icon(sprite) : null, node('span', { textContent: text }));
    const heading = text => node('p', { textContent: text });
    dropdown($('rules-changes'), $('rules-changes-menu'), { prepare: () => {
      note();
      const b = getBase();
      $('rules-changes-menu').replaceChildren(...changes().map(f => node('button', { type: 'button', onclick: () => { $('rules-changes-menu').hidePopover(); reveal(f.key, true); } },
        node('span', { textContent: label(f) }), node('b', { textContent: format(f, get(f.key)) }), node('small', { textContent: format(f, baseValue(f.key)) }))),
      item(`Reset all to ${b.name}`, () => load(b.rules), 'arrow-back-up'));
    } });
    $('rules-reset').onclick = () => choose(() => { for (const r of view.tab.rows) reset(r.f); });

    const readPresets = () => { try { return JSON.parse(localStorage.getItem(PRESETS) || '[]').filter(file => typeof file === 'string'); } catch { return []; } };
    function writePresets(list, text) {
      try { localStorage.setItem(PRESETS, JSON.stringify(list)); note(text); return true; } catch { note('Could not save presets on this device.'); return false; }
    }
    // The rules as they are, or a word about why they can't be kept.
    const whole = why => { const rules = current(); if (!rules) note(why); return rules; };
    async function savePreset() {
      const rules = whole('Fix the rules before saving them.');
      if (!rules) return;
      const answer = await ask({ title: 'Save preset', input: { label: 'Preset name', value: name || '', maxLength: Rules.MAX_NAME } });
      if (!answer) return;
      const file = Rules.toFile(rules, answer), preset = Rules.fromFile(file);
      if (writePresets([...readPresets(), file], `Saved ${preset.name}`)) { name = preset.name; onChange(true, false); }
    }
    async function copyLink() {
      const rules = whole('Fix the rules before sharing them.');
      if (!rules) return;
      const origin = window.ubuPlatform?.publicOrigin?.() || location.origin;
      try { await navigator.clipboard.writeText(`${origin}/?r=${encodeURIComponent(Rules.encodeCode(rules, name))}`); note('Link copied'); } catch { note('Could not copy the link on this device.'); }
    }
    function saveFile() {
      const rules = whole('Fix the rules before saving them.');
      if (!rules) return;
      const file = (name || '').replace(/[^\w -]+/g, '').trim() || 'ububall-rules', a = node('a', { href: URL.createObjectURL(new Blob([Rules.toFile(rules, name)], { type: 'application/json' })), download: `${file}.json` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    dropdown($('rules-save'), $('rules-save-menu'), { prepare: () => note() });
    $('rules-save-menu').replaceChildren(item('Save preset on this device', savePreset, 'pin'), item('Copy link', copyLink, 'share'), item('Save rules file', saveFile, 'download'));
    $('rules-file').onchange = async () => {
      const file = $('rules-file').files?.[0];
      $('rules-file').value = '';
      if (!file) return;
      try { const back = Rules.fromFile(await file.text()); load(back.rules, back.name); note(`Loaded ${back.name || 'rules'}`); } catch (error) { note(error.message || 'This is not a rules file.'); }
    };
    dropdown($('rules-load'), $('rules-load-menu'), { prepare: () => {
      note();
      const list = readPresets(), rows = list.map((file, i) => {
        let preset;
        try { preset = Rules.fromFile(file); } catch { return null; }
        const caption = preset.name || 'Custom rules', small = (sprite, text, run) => Object.assign(item('', run, sprite), { ariaLabel: `${text} ${caption}` });
        return node('div', {}, item(caption, () => { load(preset.rules, preset.name); note(`Loaded ${caption}`); }),
          small('edit', 'Rename', async () => { const answer = await ask({ title: 'Rename preset', input: { label: 'Preset name', value: caption, maxLength: Rules.MAX_NAME } }); if (answer) writePresets(list.with(i, Rules.toFile(preset.rules, answer)), `Renamed ${caption}`); }),
          small('trash', 'Delete', async () => { if (await confirm({ title: 'Delete preset', message: caption, confirmLabel: 'Delete', danger: true })) writePresets(list.toSpliced(i, 1), `Deleted ${caption}`); }));
      }).filter(Boolean);
      $('rules-load-menu').replaceChildren(...(rows.length ? rows : [heading('No saved presets yet')]), item('Open a file', () => $('rules-file').click(), 'upload'));
    } });

    // ---- Kickoff spots ----
    const snap = p => ({ x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 });
    function spots(team) {
      const { count, formation } = settings.roster[team ? 'right' : 'left'];
      if (Array.isArray(formation) && formation.length === count) return formation.map(p => ({ x: p.x, y: p.y }));
      return Rules.formationSpots(Rules.rinkGeometry(settings), team, count, null, radiiNow()?.[team] ?? null, { ballRadius: settings.ball.radius }) || [];
    }
    // The legal spot nearest (x, y) for one ubu: inside its half, clear of the boards, the ball and its teammates. Searches
    // outward in rings, and null keeps the ubu where it is.
    function legalSpot(team, slot, x, y) {
      const rink = Rules.rinkGeometry(settings), all = settings.roster[team ? 'right' : 'left'].formation.slice(), radii = radiiNow()?.[team] ?? null, ballRadius = settings.ball.radius, radius = radii?.[slot] ?? Rules.UBU_RADIUS;
      const fits = p => { all[slot] = p; return !Rules.validateFormation(rink, team, all.length, all, radii, { ballRadius }).problems.some(q => q.slot === slot || q.other === slot); };
      const at = (px, py) => snap(Rules.clampFormationSpot(rink, team, px, py, radius, 0, ballRadius)), start = at(x, y);
      if (fits(start)) return start;
      for (let d = 2; d <= 400; d += 2) {
        const n = Math.max(12, Math.round(d / 2));
        for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2, p = at(start.x + Math.cos(a) * d, start.y + Math.sin(a) * d); if (fits(p)) return p; }
      }
      return null;
    }
    function moveUbu(team, slot, x, y, live) {
      const side = settings.roster[team ? 'right' : 'left'];
      if (!Array.isArray(side.formation) || side.formation.length !== side.count) side.formation = spots(team).map(snap);
      const spot = legalSpot(team, slot, x, y);
      if (spot) side.formation[slot] = spot;
      if (sameTeams) mirrorTeams(team);
      refresh(live); note();
    }

    // The edited ruleset, or null while it has problems.
    function current() {
      if (problemsNow().length) return null;
      try { return Rules.resolve({ defaults: version, settings }); } catch { return null; }
    }
    function load(rules, ruleName = null) {
      version = Rules.DEFAULTS;
      settings = structuredClone(Rules.resolve({ defaults: version, settings: rules.settings }).settings);
      name = ruleName;
      linked = Rules.FIELDS.filter(f => isGoalEnd(f, 'left')).every(f => Rules.sameValue(get(f.key), get(f.key.replace('goals.left.', 'goals.right.'))));
      const { left, right } = settings.roster;
      sameTeams = left.count === right.count && (left.formation === null ? right.formation === null : Rules.sameValue(mirror(left.formation), right.formation));
      refresh();
    }
    // The base changed (a rule turned on or off beside Custom): every setting still at the old base value takes the new
    // one, and those the player changed stay as they are.
    function rebase(previous) {
      for (const f of Rules.FIELDS) {
        const v = get(f.key);
        if (v !== undefined && Rules.sameValue(v, Rules.get(previous.settings, f.key))) reset(f);
      }
      refresh();
    }
    return {
      load, rebase, refresh, reveal, spots, moveUbu, radii: radiiNow, rules: current, settings: () => settings, get name() { return name; }, get linked() { return linked; }, get tab() { return view?.tab.name; },
      open() {
        if (!view) build();
        note(); paint();
        // The Changes list compares against the mode. Cancel goes back to this visit's starting point.
        const original = { settings: structuredClone(settings), name, linked, sameTeams };
        return {
          changed: () => Rules.FIELDS.some(f => !Rules.sameValue(get(f.key), Rules.get(original.settings, f.key))),
          restore() { ({ settings, name, linked, sameTeams } = original); }
        };
      },
      // Once the page is up, its tab may be out of sight.
      show() { view.tab.key.scrollIntoView({ block: 'nearest', inline: 'center' }); },
      // Drags on the rink: as near to `value` as the rules allow.
      set(key, value, live) { setLegal(Rules.FIELD[key], value); refresh(live); note(blocked); },
      // A measurement on the drawing was picked: its number, ready to type over.
      edit(key) { reveal(key, true); const input = view.rows.get(key)?.r.line.querySelector('.rule-number'); input?.focus({ preventScroll: true }); input?.select(); }
    };
  }
  return { create };
})();
