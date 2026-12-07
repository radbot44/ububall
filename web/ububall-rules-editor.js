/* New match â†’ Custom: edits a ruleset field by field from the rules schema (shared/ububall-rules.js).
   Every setting is marked, counted and reset against a base ruleset (the Classic, Pulse and Blitz
   rules turned on beside Custom). Groups fold to a summary of their changes; fine-tuning-only
   groups sit behind one toggle. A sticky rink preview takes drags to place kickoff spots. Presets
   and rules files live in one menu. Problems show at the settings involved. */
(function (root) {
  'use strict';

  // Whole-number settings with at most this many steps get âˆ’ / + buttons instead of a slider.
  const STEPPER_STEPS = 40;

  function createRulesEditor({ host, Rules, drawPreview = null, getRadii = null, onChange = null, getBase = null, doc = root.document } = {}) {
    const ui = root.gameUi;
    const el = (tag, props = {}, ...kids) => {
      const node = Object.assign(doc.createElement(tag), props);
      for (const kid of kids) if (kid != null) node.append(kid);
      return node;
    };
    // linked: one goal setup at both ends. sameTeams: one roster and (mirrored) formation for both teams.
    let version = Rules.DEFAULTS, settings = structuredClone(Rules.defaults()), name = null, linked = true, sameTeams = true;
    let dragSpot = null, fineTuning = false, changedKeys = [];
    const rows = new Map(), groups = new Map();

    const base = () => getBase?.() ?? { rules: Rules.builtIn('standard'), name: 'Standard' };
    const isGoalEnd = (f, end) => f.group === 'Goals' && f.end === end;
    const isTeamEnd = (f, end) => f.group === 'Rosters and kickoff' && f.end === end;
    const get = key => Rules.get(settings, key);
    // A formation seen from the other end: reflected across the centre line.
    const mirror = spots => {
      if (!Array.isArray(spots)) return spots;
      const cx = Rules.rinkGeometry(settings).cx;
      return spots.map(p => ({ x: 2 * cx - p.x, y: p.y }));
    };
    const set = (key, value) => {
      const path = Rules.FIELD[key].path;
      let at = settings;
      for (let i = 0; i < path.length - 1; i++) at = at[path[i]];
      at[path[path.length - 1]] = value;
      if (linked && key.startsWith('goals.left.')) set(key.replace('goals.left.', 'goals.right.'), value);
      for (const side of ['left', 'right']) {
        const r = settings.roster[side];
        if (key === `roster.${side}.count` && r.formation && r.formation.length !== value) r.formation = null;
      }
      if (sameTeams && (key.startsWith('roster.left.') || key === 'rink.width')) mirrorTeams(0);
    };
    // Copies one team's roster to the other: team 0 copies left to right, team 1 right to left.
    function mirrorTeams(from) {
      const [src, dst] = from === 0 ? ['left', 'right'] : ['right', 'left'];
      settings.roster[dst].count = settings.roster[src].count;
      settings.roster[dst].formation = mirror(settings.roster[src].formation);
    }
    const baseValue = key => Rules.get(base().rules.settings, key);
    const scaleOf = f => f.show?.scale ?? 1;
    const shown = (f, v) => f.show ? Number((v * f.show.scale).toFixed(6)) : v;
    const integral = f => f.kind === 'int' || ['ticks', 'ubus', 'turns'].includes(f.unit);
    const stored = (f, v) => integral(f) ? Math.round(v / scaleOf(f)) : v;
    const clamp = (f, v) => Math.min(f.max, Math.max(f.min, v));
    const applies = f => (!f.requires || get(f.requires) != null) && (!f.when || Object.entries(f.when).every(([k, v]) => get(k) === v));
    const counted = f => applies(f) && !(linked && isGoalEnd(f, 'right')) && !(sameTeams && isTeamEnd(f, 'right'));
    const label = f => linked && isGoalEnd(f, 'left') ? f.label.replace('Left goal', 'Goal')
      : sameTeams && isTeamEnd(f, 'left') ? f.label.replace('Left team ubus', 'Ubus per team').replace('Left team formation', 'Formation')
      : f.label;
    // Rink distances are in internal pixels the player never sees at that size: show the number alone.
    const unitOf = f => { const unit = f.show?.unit ?? f.unit ?? ''; return /px/.test(unit) ? '' : unit; };

    // Edits stop at the edge of what is legal: a change that would add a problem the rules did not
    // already have is refused, and a number moves only as far toward its target as stays legal.
    const problemsNow = () => { const radii = currentRadii(); return Rules.problems(settings, radii ? { radii } : undefined); };
    function tryEdit(change) {
      const before = new Set(problemsNow().map(p => p.message)), saved = structuredClone(settings);
      change();
      if (problemsNow().every(p => before.has(p.message))) return true;
      settings = saved;
      return false;
    }
    function setLegal(f, target) {
      const from = get(f.key);
      if (tryEdit(() => set(f.key, target)) || from === null || typeof target !== 'number') return;
      // Furthest legal value between the current one and the target, in the setting's own steps.
      const step = integral(f) ? f.step || 1 : (f.max - f.min) / 1000;
      let lo = 0, hi = Math.round(Math.abs(target - from) / step), dir = Math.sign(target - from);
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        const saved = structuredClone(settings);
        if (tryEdit(() => set(f.key, clamp(f, from + dir * mid * step)))) { lo = mid; settings = saved; } else hi = mid;
      }
      if (lo) tryEdit(() => set(f.key, clamp(f, from + dir * lo * step)));
    }
    function format(f, v) {
      if (v === null || v === undefined) return f.nullLabel ?? 'Off';
      if (f.kind === 'bool') return v ? 'On' : 'Off';
      if (f.kind === 'choice') return f.choiceLabels?.[v] ?? String(v);
      if (f.kind === 'formation') return Array.isArray(v) ? 'Manual' : 'Automatic';
      const unit = unitOf(f);
      return `${Number(shown(f, v).toFixed(3))}${unit ? ` ${unit}` : ''}`;
    }
    const snap = p => ({ x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 });

    // Header: what the rules start from, how many settings differ, and the presets and files menu.
    const fromText = el('span', { className: 'rules-from' });
    const changesButton = el('button', { type: 'button', className: 'rules-changes' });
    const changesList = el('div', { className: 'rules-changes-list' });
    const changesPanel = el('div', { className: 'game-panel rules-changes-panel' }, changesList);
    changesPanel.setAttribute('popover', 'auto');
    ui.dropdown(changesButton, changesPanel, { prepare: renderChanges });

    const status = el('p', { className: 'rules-status', role: 'status' });
    const fileInput = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      try {
        const back = Rules.fromFile(await file.text());
        load(back.rules, back.name);
        status.textContent = `Loaded ${back.name || 'rules'} from ${file.name}.`;
      } catch (error) {
        status.textContent = error.message || 'This is not a rules file.';
      }
    };

    const presetsKey = 'ububall-local-rules';
    function readPresets() {
      try {
        const files = JSON.parse(root.localStorage.getItem(presetsKey) || '[]');
        return Array.isArray(files) ? files.filter(file => typeof file === 'string') : [];
      } catch { return []; }
    }
    let saved = readPresets();
    function writePresets(next) {
      try {
        root.localStorage.setItem(presetsKey, JSON.stringify(next));
        saved = next;
        renderPresets();
        return true;
      } catch {
        status.textContent = 'Could not save presets on this device.';
        return false;
      }
    }
    const menuButton = el('button', { type: 'button', className: 'icon-button rules-menu-button', ariaLabel: 'Presets and rules files' }, ui.icon('dots'));
    const presetList = el('div', { className: 'rules-saved-list' });
    const menuAction = (text, run) => el('button', { type: 'button', className: 'quiet', textContent: text, onclick: () => { menuPanel.hidePopover(); run(); } });
    const resetAll = menuAction('Reset all', () => load(base().rules, null));
    const menuPanel = el('div', { className: 'game-panel rules-menu' },
      el('p', { className: 'rules-menu-label', textContent: 'Saved presets' }), presetList,
      el('div', { className: 'rules-menu-actions' },
        menuAction('Save preset', savePreset),
        menuAction('Copy share link', copyShareLink),
        menuAction('Import rules', () => fileInput.click()),
        menuAction('Export rules', exportFile),
        resetAll));
    menuPanel.setAttribute('popover', 'auto');
    ui.dropdown(menuButton, menuPanel, { align: 'end', prepare: () => {
      saved = readPresets(); renderPresets();
      resetAll.textContent = `Reset all to ${base().name}`;
    } });
    async function savePreset() {
      const rules = current();
      if (!rules) { status.textContent = 'Fix the rules before saving them.'; return; }
      const answer = await ui.ask({ title: 'Save preset', input: { label: 'Preset name', value: name || '', maxLength: Rules.MAX_NAME } });
      if (!answer) return;
      const file = Rules.toFile(rules, answer), preset = Rules.fromFile(file);
      if (writePresets([...saved, file])) { name = preset.name; status.textContent = `Saved ${name}.`; }
    }
    function renderPresets() {
      presetList.replaceChildren();
      saved.forEach((file, index) => {
        let preset;
        try { preset = Rules.fromFile(file); } catch { return; }
        const caption = preset.name || 'Custom game';
        const loadButton = el('button', { type: 'button', className: 'rules-saved-load', textContent: caption, onclick: () => {
          menuPanel.hidePopover(); load(preset.rules, preset.name); status.textContent = `Loaded ${caption}.`;
        } });
        const rename = el('button', { type: 'button', className: 'icon-button', ariaLabel: `Rename ${caption}`, onclick: async () => {
          menuPanel.hidePopover();
          const answer = await ui.ask({ title: 'Rename preset', input: { label: 'Preset name', value: caption, maxLength: Rules.MAX_NAME } });
          if (!answer) return;
          const next = [...saved];
          next[index] = Rules.toFile(preset.rules, answer);
          if (writePresets(next)) status.textContent = `Renamed ${caption}.`;
        } }, ui.icon('edit'));
        const remove = el('button', { type: 'button', className: 'icon-button', ariaLabel: `Delete ${caption}`, onclick: async () => {
          menuPanel.hidePopover();
          if (await ui.confirm({ title: 'Delete preset', message: caption, confirmLabel: 'Delete', danger: true }) &&
              writePresets(saved.filter((_, i) => i !== index))) status.textContent = `Deleted ${caption}.`;
        } }, ui.icon('trash'));
        presetList.append(el('div', { className: 'rules-saved-item' }, loadButton, rename, remove));
      });
      if (!presetList.childElementCount) presetList.append(el('p', { className: 'rules-note', textContent: 'No saved presets yet.' }));
    }

    const head = el('div', { className: 'rules-head' },
      el('strong', { className: 'rules-title', textContent: 'Custom' }), fromText, changesButton,
      el('span', { className: 'rules-head-gap' }), menuButton, changesPanel, menuPanel, fileInput);

    // The rink preview: sticky beside the settings on wide sheets, above them on narrow ones.
    const preview = el('canvas', { className: 'rules-preview', width: 600, height: 360 });
    preview.setAttribute('aria-label', 'Rink preview. Drag any ubu spot to customize its kickoff position.');
    const side = el('div', { className: 'rules-side' }, preview);

    const linkBox = el('input', { type: 'checkbox', className: 'rules-switch', checked: true, onchange: () => {
      linked = linkBox.checked;
      if (linked) for (const f of Rules.FIELDS) if (isGoalEnd(f, 'left')) set(f.key, get(f.key));
      refresh();
    } });
    linkBox.setAttribute('role', 'switch');
    const teamsBox = el('input', { type: 'checkbox', className: 'rules-switch', checked: true, onchange: () => {
      if (teamsBox.checked && !tryEdit(() => mirrorTeams(0))) { teamsBox.checked = false; return; }
      sameTeams = teamsBox.checked;
      refresh();
    } });
    teamsBox.setAttribute('role', 'switch');

    const fields = el('div', { className: 'rules-fields' });
    const fineBox = el('div', { className: 'rules-fine-groups' });
    const fineButton = el('button', { type: 'button', className: 'rules-fine', onclick: () => { fineTuning = !fineTuning; refresh(); } });
    const hasBasic = new Set(Rules.FIELDS.filter(f => f.basic).map(f => f.group));

    for (const f of Rules.FIELDS) {
      let g = groups.get(f.group);
      if (!g) g = groups.set(f.group, makeGroup(f.group)).get(f.group);
      g.rows.append(row(f));
    }
    fields.append(fineButton, fineBox);
    host.replaceChildren(head, status, el('div', { className: 'rules-body' }, side, fields));
    // Match setup opens on the first group; the rest start folded.
    groups.values().next().value.open = true;

    function makeGroup(group) {
      const fine = !hasBasic.has(group);
      const g = { name: group, fine, open: false, all: fine, hadProblems: false, rows: el('div', { className: 'rules-group-rows' }) };
      g.chevron = ui.icon('chevron-right');
      g.badge = el('span', { className: 'rules-badge' });
      g.summary = el('span', { className: 'rules-summary' });
      g.toggle = el('button', { type: 'button', className: 'rules-group-toggle', onclick: () => { g.open = !g.open; refresh(); } },
        g.chevron, el('span', { className: 'rules-group-name', textContent: group }), g.badge, g.summary);
      g.reset = el('button', { type: 'button', className: 'icon-button rules-reset', onclick: () => {
        for (const field of Rules.FIELDS) if (field.group === group) set(field.key, structuredClone(baseValue(field.key)));
        refresh();
      } }, ui.icon('arrow-back-up'));
      g.more = el('button', { type: 'button', className: 'rules-more', onclick: () => { g.all = !g.all; refresh(); } });
      g.body = el('div', { className: 'rules-group-body' });
      if (group === 'Goals') g.body.append(el('label', { className: 'rules-link' }, linkBox, el('span', { textContent: 'Same goal at both ends' })));
      if (group === 'Rosters and kickoff') g.body.append(el('label', { className: 'rules-link' }, teamsBox, el('span', { textContent: 'Same setup for both teams' })));
      g.body.append(g.rows, g.more);
      g.section = el('section', { className: 'rules-group' }, el('h3', { className: 'rules-group-head' }, g.toggle), g.reset, g.body);
      (fine ? fineBox : fields).append(g.section);
      return g;
    }

    function currentRadii() {
      return typeof getRadii === 'function' ? getRadii(settings) : null;
    }

    function previewSpotsFor(team) {
      const sideKey = team === 0 ? 'left' : 'right';
      const count = settings.roster[sideKey].count;
      const manual = settings.roster[sideKey].formation;
      const radii = currentRadii();
      const rink = Rules.rinkGeometry(settings);
      if (Array.isArray(manual) && manual.length === count) return manual.map(p => ({ x: p.x, y: p.y }));
      return Rules.formationSpots(rink, team, count, null, radii ? radii[team] : null, { ballRadius: settings.ball.radius }) || [];
    }

    function previewPoint(event) {
      const rect = preview.getBoundingClientRect();
      if (!(rect.width > 0) || !(rect.height > 0)) return null;
      const r = Rules.rinkGeometry(settings), f = r.frame;
      return {
        x: f.x + ((event.clientX - rect.left) / rect.width) * f.w,
        y: f.y + ((event.clientY - rect.top) / rect.height) * f.h,
        rink: r
      };
    }

    preview.addEventListener('pointerdown', event => {
      if (event.button !== 0 && event.pointerType !== 'touch') return;
      const pt = previewPoint(event);
      if (!pt) return;
      const radii = currentRadii();
      let best = null, bestD = Infinity;
      for (const team of [0, 1]) {
        const spots = previewSpotsFor(team);
        for (let slot = 0; slot < spots.length; slot++) {
          const sp = spots[slot];
          const r = radii?.[team]?.[slot] ?? Rules.UBU_RADIUS;
          const d = Math.hypot(pt.x - sp.x, pt.y - sp.y);
          if (d <= Math.max(r + 14, 28) && d < bestD) { best = { team, slot, radius: r }; bestD = d; }
        }
      }
      if (!best) return;
      event.preventDefault();
      preview.setPointerCapture?.(event.pointerId);
      const sideKey = best.team === 0 ? 'left' : 'right';
      if (!Array.isArray(settings.roster[sideKey].formation) || settings.roster[sideKey].formation.length !== settings.roster[sideKey].count) {
        settings.roster[sideKey].formation = previewSpotsFor(best.team).map(snap);
      }
      dragSpot = { pointerId: event.pointerId, team: best.team, slot: best.slot, radius: best.radius };
      preview.classList.add('dragging');
      refresh();
    });

    preview.addEventListener('pointermove', event => {
      if (!dragSpot || event.pointerId !== dragSpot.pointerId) return;
      const pt = previewPoint(event);
      if (!pt) return;
      const spot = legalSpot(pt.rink, dragSpot, pt.x, pt.y);
      if (!spot) return;
      settings.roster[dragSpot.team === 0 ? 'left' : 'right'].formation[dragSpot.slot] = spot;
      if (sameTeams) mirrorTeams(dragSpot.team);
      refresh();
    });

    // The legal kickoff spot nearest (x, y) for the dragged ubu: inside its half, clear of the boards,
    // the ball and its teammates. Searches outward in rings; null keeps the ubu where it is.
    function legalSpot(rink, drag, x, y) {
      const { team, slot, radius } = drag, sideKey = team === 0 ? 'left' : 'right';
      const spots = settings.roster[sideKey].formation.slice(), radii = currentRadii()?.[team] ?? null;
      const ballRadius = settings.ball.radius;
      const fits = p => {
        spots[slot] = p;
        return !Rules.validateFormation(rink, team, spots.length, spots, radii, { ballRadius }).problems.some(q => q.slot === slot || q.other === slot);
      };
      const at = (px, py) => snap(Rules.clampFormationSpot(rink, team, px, py, radius, 0, ballRadius));
      const start = at(x, y);
      if (fits(start)) return start;
      for (let d = 2; d <= 400; d += 2) {
        const n = Math.max(12, Math.round(d / 2));
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2, p = at(start.x + Math.cos(a) * d, start.y + Math.sin(a) * d);
          if (fits(p)) return p;
        }
      }
      return null;
    }

    const endDrag = event => {
      if (!dragSpot || (event && event.pointerId !== dragSpot.pointerId)) return;
      dragSpot = null;
      preview.classList.remove('dragging');
      refresh();
    };
    preview.addEventListener('pointerup', endDrag);
    preview.addEventListener('pointercancel', endDrag);
    preview.addEventListener('lostpointercapture', () => { if (dragSpot) { dragSpot = null; preview.classList.remove('dragging'); refresh(); } });

    function switchFor(text, onchange) {
      const input = el('input', { type: 'checkbox', className: 'rules-switch', ariaLabel: text, onchange });
      input.setAttribute('role', 'switch');
      return input;
    }

    // One setting: label and help, its control, and a reset that shows once it differs from the base.
    function row(f) {
      const nameEl = el('span', { className: 'rules-name' });
      const was = el('small', { className: 'rules-was' });
      let help = null;
      if (f.help) {
        help = el('button', { type: 'button', className: 'icon-button rules-help' }, ui.icon('info-circle'));
        ui.helpTooltip(help, f.help);
      }
      const alert = el('span', { className: 'rules-alert', role: 'img', ariaLabel: 'Conflicts with other settings', hidden: true }, ui.icon('alert-triangle'));
      const caption = el('div', { className: 'rules-label' }, el('span', { className: 'rules-label-text' }, nameEl, was), help, alert);
      const control = el('div', { className: 'rules-control' });
      const reset = el('button', { type: 'button', className: 'icon-button rules-reset' }, ui.icon('arrow-back-up'));
      reset.onclick = () => { set(f.key, structuredClone(baseValue(f.key))); refresh(); };
      const line = el('div', { className: 'rules-row' }, caption, control, reset);
      line.dataset.rule = f.key;
      const r = { f, line, name: nameEl, was, help, alert, reset };
      if (f.kind === 'bool') {
        r.toggle = switchFor(f.label, () => { tryEdit(() => set(f.key, r.toggle.checked)); refresh(); });
        control.append(r.toggle);
      } else if (f.kind === 'choice') {
        r.choices = f.choices.map(c => el('button', { type: 'button', className: 'rules-choice', textContent: f.choiceLabels?.[c] ?? c,
          onclick: () => { tryEdit(() => set(f.key, c)); refresh(); } }));
        control.append(el('div', { className: 'rules-choices', role: 'group', ariaLabel: f.label }, ...r.choices));
      } else if (f.kind === 'formation') {
        const team = f.end === 'left' ? 0 : 1;
        const autoBtn = el('button', { type: 'button', className: 'rules-choice', textContent: 'Automatic', onclick: () => { tryEdit(() => set(f.key, null)); refresh(); } });
        const manualBtn = el('button', { type: 'button', className: 'rules-choice', textContent: 'Manual', onclick: () => {
          if (!Array.isArray(get(f.key))) {
            const spots = previewSpotsFor(team);
            if (spots.length) set(f.key, spots.map(snap));
          }
          refresh();
        } });
        r.formationBtns = [autoBtn, manualBtn];
        control.append(el('div', { className: 'rules-choices', role: 'group', ariaLabel: f.label }, autoBtn, manualBtn));
      } else {
        const scale = scaleOf(f), stepRaw = f.step || 1;
        const step = integral(f) ? stepRaw * scale : 'any';
        r.number = el('input', { type: 'number', className: 'rules-number', min: f.min * scale, max: f.max * scale, step });
        const take = input => {
          if (input.value === '') return;
          const v = Number(input.value);
          if (Number.isFinite(v)) { setLegal(f, clamp(f, stored(f, v))); refresh(input === r.number); }
        };
        r.number.oninput = () => {
          if (r.number.value === '') return;
          const v = Number(r.number.value);
          if (Number.isFinite(v) && v >= f.min * scale && v <= f.max * scale) take(r.number);
        };
        r.number.onchange = () => { take(r.number); refresh(); };
        const unit = el('span', { className: 'rules-unit', textContent: unitOf(f) });
        if (integral(f) && (f.max - f.min) / stepRaw <= STEPPER_STEPS) {
          const nudge = d => { setLegal(f, clamp(f, (get(f.key) ?? f.onValue ?? f.min) + d * stepRaw)); refresh(); };
          r.less = el('button', { type: 'button', className: 'rules-step', ariaLabel: `Less ${f.label}`, onclick: () => nudge(-1) }, ui.icon('minus'));
          r.more = el('button', { type: 'button', className: 'rules-step', ariaLabel: `More ${f.label}`, onclick: () => nudge(1) }, ui.icon('plus'));
          r.value = el('div', { className: 'rules-value' }, el('div', { className: 'rules-stepper' }, r.less, r.number, r.more), unit);
        } else {
          r.slider = el('input', { type: 'range', className: 'game-slider', min: f.min * scale, max: f.max * scale, step });
          r.slider.oninput = () => take(r.slider);
          r.value = el('div', { className: 'rules-value rules-value-wide' }, r.slider, r.number, unit);
        }
        if (f.nullable) {
          r.off = switchFor(f.label, () => { tryEdit(() => set(f.key, r.off.checked ? f.onValue ?? f.min : null)); refresh(); });
          r.offText = el('span', { className: 'rules-off', textContent: f.nullLabel });
          control.append(r.off, r.offText);
        }
        control.append(r.value);
      }
      rows.set(f.key, r);
      return line;
    }

    function refresh(editingNumber = false) {
      const b = base(), radii = currentRadii();
      const found = Rules.problems(settings, radii ? { radii } : undefined), bad = new Set(found.flatMap(p => p.keys));
      changedKeys = [];
      for (const [key, r] of rows) {
        const f = r.f, v = get(key), std = Rules.get(b.rules.settings, key), g = groups.get(f.group);
        const same = Rules.sameValue(v, std), shownRow = counted(f);
        r.changed = shownRow && !same;
        if (r.changed) changedKeys.push(key);
        r.name.textContent = label(f);
        r.was.textContent = same ? '' : `${b.name}: ${format(f, std)}`;
        r.help?.setAttribute('aria-label', `About ${label(f)}`);
        r.alert.hidden = !bad.has(key);
        r.line.hidden = !shownRow || (!g.all && !f.basic && same && !bad.has(key));
        r.line.classList.toggle('changed', !same);
        r.line.classList.toggle('invalid', bad.has(key));
        r.reset.disabled = same;
        r.reset.title = `Reset to ${b.name}`;
        r.reset.setAttribute('aria-label', `Reset ${label(f)} to ${b.name}`);
        if (r.toggle) r.toggle.checked = v;
        if (r.choices) r.choices.forEach((button, i) => button.setAttribute('aria-pressed', String(f.choices[i] === v)));
        if (r.formationBtns) {
          r.formationBtns[0].setAttribute('aria-pressed', String(!Array.isArray(v)));
          r.formationBtns[1].setAttribute('aria-pressed', String(Array.isArray(v)));
        }
        if (r.number) {
          const off = v === null;
          r.number.setAttribute('aria-label', label(f));
          if (r.off) { r.off.checked = !off; r.off.setAttribute('aria-label', label(f)); r.offText.hidden = !off; }
          r.value.hidden = off;
          if (!off) {
            if (r.slider) {
              r.slider.setAttribute('aria-label', label(f));
              r.slider.value = shown(f, v);
              r.slider.style.setProperty('--fill-pct', `${(v - f.min) / (f.max - f.min) * 100}%`);
            }
            if (r.less) { r.less.disabled = v <= f.min; r.more.disabled = v >= f.max; }
            if (!editingNumber || doc.activeElement !== r.number) r.number.value = shown(f, v);
          }
        }
      }
      let fineChanged = 0;
      for (const g of groups.values()) {
        const groupRows = [...rows.values()].filter(r => r.f.group === g.name);
        const changed = groupRows.filter(r => r.changed);
        const problems = groupRows.filter(r => counted(r.f) && bad.has(r.f.key));
        if (problems.length && !g.hadProblems) g.open = true;
        g.hadProblems = problems.length > 0;
        if (g.fine) fineChanged += changed.length;
        g.section.hidden = (g.fine && !fineTuning) || !groupRows.some(r => counted(r.f));
        g.section.classList.toggle('open', g.open);
        g.toggle.setAttribute('aria-expanded', String(g.open));
        g.body.hidden = !g.open;
        g.badge.textContent = problems.length ? '!' : String(changed.length);
        g.badge.hidden = !problems.length && !changed.length;
        g.badge.classList.toggle('warn', problems.length > 0);
        g.summary.textContent = changed.length ? changed.map(r => `${label(r.f)} ${format(r.f, get(r.f.key))}`).join(' · ') : `Same as ${b.name}`;
        g.reset.hidden = !changed.length;
        g.reset.setAttribute('aria-label', `Reset ${g.name} to ${b.name}`);
        g.reset.title = `Reset group to ${b.name}`;
        const extra = groupRows.filter(r => !r.f.basic && counted(r.f)).length;
        g.more.hidden = g.fine || !extra;
        g.more.textContent = g.all ? 'Hide advanced' : `Advanced (${extra})`;
      }
      fineButton.textContent = fineChanged ? `Fine tuning · ${fineChanged} changed` : 'Fine tuning';
      fineButton.setAttribute('aria-expanded', String(fineTuning));
      fromText.textContent = `from ${b.name}`;
      const n = changedKeys.length;
      changesButton.textContent = n ? `${n} change${n === 1 ? '' : 's'}` : 'No changes';
      changesButton.classList.toggle('some', n > 0);
      const geometryBad = found.some(p => p.keys.some(k => Rules.FIELD[k].group === 'Rink' || Rules.FIELD[k].group === 'Goals'));
      if (!geometryBad) drawPreview?.(preview, current(), { settings, radii, dragSpot, badKeys: bad });
      preview.classList.toggle('invalid', found.length > 0);
      onChange?.(found.length === 0);
    }

    // Every changed setting against the base; picking one opens its group and shows the row.
    function renderChanges() {
      const b = base();
      changesList.replaceChildren(el('p', { className: 'rules-menu-label', textContent: `Changed from ${b.name}` }));
      if (!changedKeys.length) { changesList.append(el('p', { className: 'rules-note', textContent: `These rules play the same as ${b.name}.` })); return; }
      for (const key of changedKeys) {
        const f = Rules.FIELD[key];
        changesList.append(el('button', { type: 'button', className: 'rules-change-item', onclick: () => { changesPanel.hidePopover(); reveal(key); } },
          el('span', { textContent: label(f) }), el('strong', { textContent: format(f, get(key)) }),
          el('small', { textContent: `${b.name}: ${format(f, baseValue(key))}` })));
      }
    }
    function reveal(key) {
      const r = rows.get(key), g = groups.get(r.f.group);
      g.open = true;
      if (g.fine) fineTuning = true;
      refresh();
      r.line.scrollIntoView({ block: 'center', behavior: 'smooth' });
      r.line.classList.remove('flash');
      void r.line.offsetWidth;
      r.line.classList.add('flash');
    }

    // The edited ruleset, or null while it has problems.
    function current() {
      const radii = currentRadii();
      if (radii && Rules.problems(settings, { radii }).length) return null;
      try { return Rules.resolve({ defaults: version, settings }); } catch { return null; }
    }
    function load(rules, ruleName = null) {
      version = Rules.DEFAULTS;
      settings = structuredClone(Rules.resolve({ defaults: version, settings: rules.settings }).settings);
      name = ruleName;
      dragSpot = null;
      linked = Rules.FIELDS.filter(f => isGoalEnd(f, 'left')).every(f => Rules.sameValue(get(f.key), get(f.key.replace('goals.left.', 'goals.right.'))));
      linkBox.checked = linked;
      const teams = settings.roster;
      sameTeams = teams.left.count === teams.right.count && (teams.left.formation === null ? teams.right.formation === null
        : Rules.sameValue(mirror(teams.left.formation), teams.right.formation));
      teamsBox.checked = sameTeams;
      status.textContent = '';
      refresh();
    }
    // The base changed (a rule turned on or off beside Custom): every setting still at the old
    // base value takes the new one; settings the player changed stay as they are.
    function rebase(previous) {
      for (const f of Rules.FIELDS) {
        const v = get(f.key);
        if (v !== undefined && Rules.sameValue(v, Rules.get(previous.settings, f.key))) set(f.key, structuredClone(baseValue(f.key)));
      }
      refresh();
    }
    async function copyShareLink() {
      const rules = current();
      if (!rules) { status.textContent = 'Fix the rules before copying a share link.'; return; }
      const code = Rules.encodeCode(rules, name);
      const origin = window.ubuPlatform?.publicOrigin?.() || location.origin;
      const url = `${origin}/?rules=${encodeURIComponent(code)}`;
      try {
        await navigator.clipboard.writeText(url);
        status.textContent = 'Share link copied.';
      } catch {
        status.textContent = 'Could not copy link on this device.';
      }
    }
    function exportFile() {
      const rules = current();
      if (!rules) { status.textContent = 'Fix the rules before exporting them.'; return; }
      const blob = new Blob([Rules.toFile(rules, name)], { type: 'application/json' });
      const a = el('a', { href: URL.createObjectURL(blob), download: `${(name || 'ububall-rules').replace(/[^\w -]+/g, '').trim() || 'ububall-rules'}.json` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    refresh();
    return { load, rebase, rules: current, settings: () => settings, get name() { return name; }, refresh };
  }

  const api = { createRulesEditor };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ububallRulesEditor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
