/* New match → Custom: edits a ruleset field by field from the rules schema (shared/ububall-rules.js),
   with a rink preview, per-setting reset, rules file import and export, and the problems the
   rules have shown at the settings involved. */
(function (root) {
  'use strict';

  const PRESETS = Object.freeze([['standard', 'Standard'], ['classic', 'Classic'], ['pulse', 'Pulse'], ['blitz', 'Blitz']]);

  function createRulesEditor({ host, Rules, drawPreview = null, getRadii = null, onChange = null, doc = root.document } = {}) {
    const el = (tag, props = {}, ...kids) => {
      const node = Object.assign(doc.createElement(tag), props);
      for (const kid of kids) if (kid != null) node.append(kid);
      return node;
    };
    let version = Rules.DEFAULTS, settings = structuredClone(Rules.defaults()), name = null, linked = true;
    let dragSpot = null, advanced = false;
    const rows = new Map(), groupNotes = new Map(), groups = new Map();

    const isGoalEnd = (f, end) => f.group === 'Goals' && f.end === end;
    const get = key => Rules.get(settings, key);
    const set = (key, value) => {
      const path = Rules.FIELD[key].path;
      let at = settings;
      for (let i = 0; i < path.length - 1; i++) at = at[path[i]];
      at[path[path.length - 1]] = value;
      if (linked && key.startsWith('goals.left.')) set(key.replace('goals.left.', 'goals.right.'), value);
      if (key === 'roster.left.count' && settings.roster.left.formation && settings.roster.left.formation.length !== value) {
        settings.roster.left.formation = null;
      }
      if (key === 'roster.right.count' && settings.roster.right.formation && settings.roster.right.formation.length !== value) {
        settings.roster.right.formation = null;
      }
    };
    const standard = key => Rules.get(Rules.defaults(version), key);
    const shown = (f, v) => f.show ? Number((v * f.show.scale).toFixed(6)) : v;
    const integral = f => f.kind === 'int' || ['ticks', 'ubus', 'turns'].includes(f.unit);
    const stored = (f, v) => integral(f) ? Math.round(v / (f.show?.scale ?? 1)) : v;
    const clamp = (f, v) => Math.min(f.max, Math.max(f.min, v));
    const applies = f => (!f.requires || get(f.requires) != null) && (!f.when || Object.entries(f.when).every(([k, v]) => get(k) === v));
    const label = f => (linked && isGoalEnd(f, 'left') ? f.label.replace('Left goal', 'Goal') : f.label);

    // Start from a built-in ruleset; import and export rules files; reset everything.
    const presetBar = el('div', { className: 'rules-presets', role: 'group', ariaLabel: 'Start from' });
    for (const [id, text] of PRESETS) {
      presetBar.append(el('button', { type: 'button', textContent: text, onclick: () => load(Rules.builtIn(id), null) }));
    }
    const fileInput = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
    const status = el('p', { className: 'rules-status', role: 'status' });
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
    const tools = el('div', { className: 'rules-tools' },
      el('button', { type: 'button', className: 'quiet', textContent: 'Import rules', onclick: () => fileInput.click() }),
      el('button', { type: 'button', className: 'quiet', textContent: 'Export rules', onclick: () => exportFile() }),
      el('button', { type: 'button', className: 'quiet', textContent: 'Reset all', onclick: () => load(Rules.resolve({ defaults: version }), null) }),
      fileInput);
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
    const presetList = el('div', { className: 'rules-saved-list' });
    const savedButton = el('button', { type: 'button', className: 'quiet', textContent: 'Local presets' });
    const savedPanel = el('div', { className: 'game-panel rules-saved-panel' }, presetList);
    savedPanel.setAttribute('popover', 'auto');
    root.gameUi.dropdown(savedButton, savedPanel, { prepare: () => { saved = readPresets(); renderPresets(); } });
    const saveButton = el('button', { type: 'button', textContent: 'Save preset', onclick: async () => {
      const rules = current();
      if (!rules) { status.textContent = 'Fix the rules before saving them.'; return; }
      const answer = await root.gameUi.ask({ title: 'Save preset', input: { label: 'Preset name', value: name || '', maxLength: Rules.MAX_NAME } });
      if (!answer) return;
      const file = Rules.toFile(rules, answer), preset = Rules.fromFile(file);
      if (writePresets([...saved, file])) { name = preset.name; status.textContent = `Saved ${name}.`; }
    } });
    function renderPresets() {
      presetList.replaceChildren();
      saved.forEach((file, index) => {
        let preset;
        try { preset = Rules.fromFile(file); } catch { return; }
        const caption = preset.name || 'Custom game';
        const loadButton = el('button', { type: 'button', textContent: caption, onclick: () => {
          savedPanel.hidePopover(); load(preset.rules, preset.name); status.textContent = `Loaded ${caption}.`;
        } });
        const rename = el('button', { type: 'button', className: 'quiet', textContent: 'Rename', ariaLabel: `Rename ${caption}`, onclick: async () => {
          savedPanel.hidePopover();
          const answer = await root.gameUi.ask({ title: 'Rename preset', input: { label: 'Preset name', value: caption, maxLength: Rules.MAX_NAME } });
          if (!answer) return;
          const next = [...saved];
          next[index] = Rules.toFile(preset.rules, answer);
          if (writePresets(next)) status.textContent = `Renamed ${caption}.`;
        } });
        const remove = el('button', { type: 'button', className: 'quiet', textContent: 'Delete', ariaLabel: `Delete ${caption}`, onclick: async () => {
          savedPanel.hidePopover();
          if (await root.gameUi.confirm({ title: 'Delete preset', message: caption, confirmLabel: 'Delete', danger: true }) &&
              writePresets(saved.filter((_, i) => i !== index))) status.textContent = `Deleted ${caption}.`;
        } });
        presetList.append(el('div', { className: 'rules-saved-item' }, loadButton, rename, remove));
      });
      if (!presetList.childElementCount) presetList.textContent = 'No saved presets.';
    }
    const modeButtons = ['Basic', 'Advanced'].map((label, i) => el('button', {
      type: 'button', className: 'rules-choice', textContent: label, onclick: () => { advanced = Boolean(i); refresh(); }
    }));
    const views = el('div', { className: 'rules-choices', role: 'group', ariaLabel: 'Rules view' }, ...modeButtons);
    const preview = el('canvas', { className: 'rules-preview', width: 600, height: 360 });
    preview.setAttribute('aria-label', 'Rink preview. Drag any ubu spot to customize its kickoff position.');
    const previewHint = el('p', { className: 'rules-note rules-preview-hint', textContent: 'Drag any ubu on the preview to set custom kickoff spots.' });
    const linkBox = el('input', { type: 'checkbox', checked: true, onchange: () => {
      linked = linkBox.checked;
      if (linked) for (const f of Rules.FIELDS) if (isGoalEnd(f, 'left')) set(f.key, get(f.key));
      refresh();
    } });
    const fields = el('div', { className: 'rules-fields' });

    for (const f of Rules.FIELDS) {
      let groupBox = groups.get(f.group);
      if (!groupBox) {
        const head = el('h3', { textContent: f.group });
        const resetGroup = el('button', { type: 'button', className: 'quiet', textContent: 'Reset group', ariaLabel: `Reset ${f.group}`, onclick: () => {
          for (const field of Rules.FIELDS) if (field.group === f.group) set(field.key, standard(field.key));
          refresh();
        } });
        groupBox = el('section', { className: 'rules-group' }, el('div', { className: 'rules-group-head' }, head, resetGroup));
        groups.set(f.group, groupBox);
        if (f.group === 'Goals') {
          groupBox.append(el('p', { className: 'rules-note', textContent: 'You defend the left goal; the CPU or your opponent the right one.' }),
            el('label', { className: 'rules-link' }, linkBox, el('span', { textContent: 'Same goal at both ends' })));
        }
        if (f.group === 'Rosters and kickoff') {
          groupBox.append(el('p', { className: 'rules-note', textContent: 'Choose 1 to 8 ubus per side. Automatic formations adapt to any rink; drag spots on the preview above for manual kickoff placement.' }));
        }
        const note = el('p', { className: 'rules-problem', role: 'alert' });
        groupNotes.set(f.group, note);
        groupBox.append(note);
        fields.append(groupBox);
      }
      groupBox.append(row(f));
    }
    host.replaceChildren(presetBar, el('div', { className: 'rules-tools' }, savedButton, saveButton, savedPanel), tools, views, status, preview, previewHint, fields);

    function currentRadii() {
      return typeof getRadii === 'function' ? getRadii(settings) : null;
    }

    function previewSpotsFor(team) {
      const side = team === 0 ? 'left' : 'right';
      const count = settings.roster[side].count;
      const manual = settings.roster[side].formation;
      const radii = currentRadii();
      const teamRadii = radii ? radii[team] : null;
      const rink = Rules.rinkGeometry(settings);
      if (Array.isArray(manual) && manual.length === count) return manual.map(p => ({ x: p.x, y: p.y }));
      return Rules.formationSpots(rink, team, count, null, teamRadii, { ballRadius: settings.ball.radius }) || [];
    }

    function previewFrame() {
      const r = Rules.rinkGeometry(settings);
      return { ...r.frame, rink: r };
    }

    function previewPoint(event) {
      const rect = preview.getBoundingClientRect();
      if (!(rect.width > 0) || !(rect.height > 0)) return null;
      const f = previewFrame();
      return {
        x: f.x + ((event.clientX - rect.left) / rect.width) * f.w,
        y: f.y + ((event.clientY - rect.top) / rect.height) * f.h,
        rink: f.rink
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
          const hitR = Math.max(r + 14, 28);
          if (d <= hitR && d < bestD) { best = { team, slot, radius: r }; bestD = d; }
        }
      }
      if (!best) return;
      event.preventDefault();
      preview.setPointerCapture?.(event.pointerId);
      const side = best.team === 0 ? 'left' : 'right';
      if (!Array.isArray(settings.roster[side].formation) || settings.roster[side].formation.length !== settings.roster[side].count) {
        settings.roster[side].formation = previewSpotsFor(best.team).map(p => ({ x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 }));
      }
      dragSpot = { pointerId: event.pointerId, team: best.team, slot: best.slot, radius: best.radius };
      preview.classList.add('dragging');
      refresh();
    });

    preview.addEventListener('pointermove', event => {
      if (!dragSpot || event.pointerId !== dragSpot.pointerId) return;
      const pt = previewPoint(event);
      if (!pt) return;
      const side = dragSpot.team === 0 ? 'left' : 'right';
      const clamped = Rules.clampFormationSpot(pt.rink, dragSpot.team, pt.x, pt.y, dragSpot.radius, 0, settings.ball.radius);
      settings.roster[side].formation[dragSpot.slot] = { x: Math.round(clamped.x * 2) / 2, y: Math.round(clamped.y * 2) / 2 };
      refresh();
    });

    const endDrag = event => {
      if (!dragSpot || (event && event.pointerId !== dragSpot.pointerId)) return;
      dragSpot = null;
      preview.classList.remove('dragging');
      refresh();
    };
    preview.addEventListener('pointerup', endDrag);
    preview.addEventListener('pointercancel', endDrag);
    preview.addEventListener('lostpointercapture', () => { if (dragSpot) { dragSpot = null; preview.classList.remove('dragging'); refresh(); } });

    function row(f) {
      const name = el('span');
      const help = el('button', { type: 'button', className: 'icon-button rules-help' }, root.gameUi.icon('info-circle'));
      root.gameUi.helpTooltip(help, f.help);
      const caption = el('div', { className: 'rules-label' }, name, help);
      const reset = el('button', { type: 'button', className: 'icon-button rules-reset', ariaLabel: `Reset ${f.label}`, title: 'Reset to standard' });
      reset.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#icon-arrow-back-up"/></svg>';
      reset.onclick = () => { set(f.key, standard(f.key)); refresh(); };
      const line = el('div', { className: 'rules-row' }, caption);
      line.dataset.rule = f.key;
      const r = { f, line, name, help, reset };
      if (f.kind === 'bool') {
        r.toggle = el('input', { type: 'checkbox', ariaLabel: f.label, className: 'rules-toggle', onchange: () => { set(f.key, r.toggle.checked); refresh(); } });
        line.append(el('label', { className: 'rules-switch' }, r.toggle, el('span', { textContent: 'On' })));
      } else if (f.kind === 'choice') {
        r.choices = f.choices.map(c => el('button', { type: 'button', className: 'rules-choice', textContent: f.choiceLabels?.[c] ?? c,
          onclick: () => { set(f.key, c); refresh(); } }));
        line.append(el('div', { className: 'rules-choices', role: 'group' }, ...r.choices));
      } else if (f.kind === 'formation') {
        const team = f.end === 'left' ? 0 : 1;
        const autoBtn = el('button', { type: 'button', className: 'rules-choice', textContent: 'Automatic', onclick: () => { set(f.key, null); refresh(); } });
        const customBtn = el('button', { type: 'button', className: 'rules-choice', textContent: 'Manual', onclick: () => {
          if (!Array.isArray(get(f.key))) {
            const spots = previewSpotsFor(team);
            if (spots.length) set(f.key, spots.map(p => ({ x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 })));
          }
          refresh();
        } });
        r.formationBtns = [autoBtn, customBtn];
        line.append(el('div', { className: 'rules-choices', role: 'group' }, autoBtn, customBtn));
      } else {
        const scale = f.show?.scale ?? 1;
        const step = integral(f) ? (f.step || 1) * scale : 'any';
        r.slider = el('input', { type: 'range', className: 'game-slider', min: f.min * scale, max: f.max * scale, step });
        r.number = el('input', { type: 'number', className: 'rules-number', min: f.min * scale, max: f.max * scale, step });
        const take = input => { if (input.value === '') return; const v = Number(input.value); if (Number.isFinite(v)) { set(f.key, clamp(f, stored(f, v))); refresh(input === r.number); } };
        r.slider.oninput = () => take(r.slider);
        r.number.oninput = () => {
          if (r.number.value === '') return;
          const v = Number(r.number.value);
          if (Number.isFinite(v) && v >= f.min * scale && v <= f.max * scale) take(r.number);
        };
        r.number.onchange = () => { take(r.number); refresh(); };
        const unit = el('span', { className: 'rules-unit', textContent: f.show?.unit ?? f.unit ?? '' });
        if (f.nullable) {
          r.off = el('input', { type: 'checkbox', ariaLabel: `${f.label} ${f.nullLabel}`, onchange: () => { set(f.key, r.off.checked ? null : f.onValue ?? f.min); refresh(); } });
          line.append(el('label', { className: 'rules-switch' }, r.off, el('span', { textContent: f.nullLabel })));
        }
        line.append(r.slider, r.number, unit);
      }
      line.append(reset);
      rows.set(f.key, r);
      return line;
    }

    function refresh(editingNumber = false) {
      modeButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(Boolean(i) === advanced)));
      const radii = currentRadii();
      const found = Rules.problems(settings, radii ? { radii } : undefined), bad = new Set(found.flatMap(p => p.keys));
      for (const [key, r] of rows) {
        const f = r.f, v = get(key), std = standard(key);
        const isSame = Rules.sameValue ? Rules.sameValue(v, std) : v === std;
        r.name.textContent = label(f);
        r.help.setAttribute('aria-label', `About ${label(f)}`);
        r.line.hidden = (!advanced && !f.basic) || !applies(f) || (linked && isGoalEnd(f, 'right'));
        r.line.classList.toggle('changed', !isSame);
        r.line.classList.toggle('invalid', bad.has(key));
        r.reset.disabled = isSame;
        if (r.toggle) r.toggle.checked = v;
        if (r.choices) r.choices.forEach((b, i) => b.setAttribute('aria-pressed', String(f.choices[i] === v)));
        if (r.formationBtns) {
          const isManual = Array.isArray(v);
          r.formationBtns[0].setAttribute('aria-pressed', String(!isManual));
          r.formationBtns[1].setAttribute('aria-pressed', String(isManual));
        }
        if (r.slider) {
          const off = v === null;
          r.slider.setAttribute('aria-label', label(f));
          r.number.setAttribute('aria-label', label(f));
          if (r.off) r.off.checked = off;
          r.slider.disabled = r.number.disabled = off;
          if (!off) {
            r.slider.value = shown(f, v);
            if (!editingNumber || doc.activeElement !== r.number) r.number.value = shown(f, v);
            r.slider.style.setProperty('--fill-pct', `${(v - f.min) / (f.max - f.min) * 100}%`);
          }
        }
      }
      for (const [group, note] of groupNotes) {
        const messages = found.filter(p => Rules.FIELD[p.keys[0]].group === group).map(p => p.message);
        groups.get(group).hidden = ![...rows.values()].some(r => r.f.group === group && !r.line.hidden);
        note.textContent = messages.join(' ');
        note.hidden = !messages.length;
      }
      const geometryBad = found.some(p => p.keys.some(k => Rules.FIELD[k].group === 'Rink' || Rules.FIELD[k].group === 'Goals'));
      if (!geometryBad) {
        drawPreview?.(preview, current(), { settings, radii, dragSpot, badKeys: bad });
      }
      preview.classList.toggle('invalid', found.length > 0);
      onChange?.(found.length === 0);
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
      linked = Rules.FIELDS.filter(f => isGoalEnd(f, 'left')).every(f => get(f.key) === get(f.key.replace('goals.left.', 'goals.right.')));
      linkBox.checked = linked;
      status.textContent = '';
      refresh();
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
    return { load, rules: current, settings: () => settings, get name() { return name; }, refresh };
  }

  const api = { createRulesEditor };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ububallRulesEditor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
