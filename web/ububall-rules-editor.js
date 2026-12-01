/* New match → Custom: edits a ruleset field by field from the rules schema (shared/ububall-rules.js),
   with a rink preview, per-setting reset, rules file import and export, and the problems the
   rules have shown at the settings involved. */
(function (root) {
  'use strict';

  const PRESETS = Object.freeze([['standard', 'Standard'], ['classic', 'Classic'], ['pulse', 'Pulse'], ['blitz', 'Blitz']]);

  function createRulesEditor({ host, Rules, drawPreview = null, onChange = null, doc = root.document } = {}) {
    const el = (tag, props = {}, ...kids) => {
      const node = Object.assign(doc.createElement(tag), props);
      for (const kid of kids) if (kid != null) node.append(kid);
      return node;
    };
    let version = Rules.DEFAULTS, settings = structuredClone(Rules.defaults()), name = null, linked = true;
    const rows = new Map(), groupNotes = new Map();

    const get = key => { let v = settings; for (const p of Rules.FIELD[key].path) v = v[p]; return v; };
    const set = (key, value) => {
      const path = Rules.FIELD[key].path;
      let at = settings;
      for (let i = 0; i < path.length - 1; i++) at = at[path[i]];
      at[path[path.length - 1]] = value;
      if (linked && key.startsWith('goals.left.')) set(key.replace('goals.left.', 'goals.right.'), value);
    };
    const standard = key => Rules.get(Rules.defaults(version), key);
    const shown = (f, v) => f.show ? Math.round(v * f.show.scale * 100) / 100 : v;
    const stored = (f, v) => f.show ? Math.round(v / f.show.scale) : Math.round(v);
    const clamp = (f, v) => Math.min(f.max, Math.max(f.min, Math.round((v - f.min) / (f.step || 1)) * (f.step || 1) + f.min));
    const applies = f => !f.when || Object.entries(f.when).every(([k, v]) => get(k) === v);
    const label = f => (linked && f.end === 'left' ? f.label.replace('Left goal', 'Goal') : f.label);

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
    const preview = el('canvas', { className: 'rules-preview', width: 600, height: 360 });
    const linkBox = el('input', { type: 'checkbox', checked: true, onchange: () => {
      linked = linkBox.checked;
      if (linked) for (const f of Rules.FIELDS) if (f.end === 'left') set(f.key, get(f.key));
      refresh();
    } });
    const fields = el('div', { className: 'rules-fields' });

    let lastGroup = null, groupBox = null;
    for (const f of Rules.FIELDS) {
      if (f.group !== lastGroup) {
        lastGroup = f.group;
        const head = el('h3', { textContent: f.group });
        groupBox = el('section', { className: 'rules-group' }, head);
        if (f.group === 'Goals') {
          groupBox.append(el('p', { className: 'rules-note', textContent: 'You defend the left goal; the CPU or your opponent the right one.' }),
            el('label', { className: 'rules-link' }, linkBox, el('span', { textContent: 'Same goal at both ends' })));
        }
        const note = el('p', { className: 'rules-problem', role: 'alert' });
        groupNotes.set(f.group, note);
        groupBox.append(note);
        fields.append(groupBox);
      }
      groupBox.append(row(f));
    }
    host.replaceChildren(presetBar, tools, status, preview, fields);

    function row(f) {
      const name = el('span', { className: 'rules-label' });
      const reset = el('button', { type: 'button', className: 'icon-button rules-reset', ariaLabel: `Reset ${f.label}`, title: 'Reset to standard' });
      reset.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#icon-arrow-back-up"/></svg>';
      reset.onclick = () => { set(f.key, standard(f.key)); refresh(); };
      const line = el('div', { className: 'rules-row' }, name);
      const r = { f, line, name, reset };
      if (f.kind === 'bool') {
        r.toggle = el('input', { type: 'checkbox', className: 'rules-toggle', onchange: () => { set(f.key, r.toggle.checked); refresh(); } });
        line.append(el('label', { className: 'rules-switch' }, r.toggle, el('span', { textContent: 'On' })));
      } else if (f.kind === 'choice') {
        r.choices = f.choices.map(c => el('button', { type: 'button', className: 'rules-choice', textContent: f.choiceLabels?.[c] ?? c,
          onclick: () => { set(f.key, c); refresh(); } }));
        line.append(el('div', { className: 'rules-choices', role: 'group' }, ...r.choices));
      } else {
        const scale = f.show?.scale ?? 1, step = (f.step || 1) * scale;
        r.slider = el('input', { type: 'range', className: 'game-slider', min: f.min * scale, max: f.max * scale, step });
        r.number = el('input', { type: 'number', className: 'rules-number', min: f.min * scale, max: f.max * scale, step });
        const take = input => { const v = Number(input.value); if (Number.isFinite(v)) { set(f.key, clamp(f, stored(f, v))); refresh(); } };
        r.slider.oninput = () => take(r.slider);
        r.number.onchange = () => take(r.number);
        const unit = el('span', { className: 'rules-unit', textContent: f.show?.unit ?? f.unit ?? '' });
        if (f.nullable) {
          r.off = el('input', { type: 'checkbox', onchange: () => { set(f.key, r.off.checked ? null : f.onValue ?? f.min); refresh(); } });
          line.append(el('label', { className: 'rules-switch' }, r.off, el('span', { textContent: f.nullLabel })));
        }
        line.append(r.slider, r.number, unit);
      }
      line.append(reset);
      rows.set(f.key, r);
      return line;
    }

    function refresh() {
      const found = Rules.problems(settings), bad = new Set(found.flatMap(p => p.keys));
      for (const [key, r] of rows) {
        const f = r.f, v = get(key);
        r.name.textContent = label(f);
        r.line.hidden = !applies(f) || (linked && f.end === 'right');
        r.line.classList.toggle('changed', v !== standard(key));
        r.line.classList.toggle('invalid', bad.has(key));
        r.reset.disabled = v === standard(key);
        if (r.toggle) r.toggle.checked = v;
        if (r.choices) r.choices.forEach((b, i) => b.setAttribute('aria-pressed', String(f.choices[i] === v)));
        if (r.slider) {
          const off = v === null;
          if (r.off) r.off.checked = off;
          r.slider.disabled = r.number.disabled = off;
          if (!off) {
            r.slider.value = shown(f, v); r.number.value = shown(f, v);
            r.slider.style.setProperty('--fill-pct', `${(v - f.min) / (f.max - f.min) * 100}%`);
          }
        }
      }
      for (const [group, note] of groupNotes) {
        const messages = found.filter(p => Rules.FIELD[p.keys[0]].group === group).map(p => p.message);
        note.textContent = messages.join(' ');
        note.hidden = !messages.length;
      }
      if (!found.length) drawPreview?.(preview, current());
      preview.classList.toggle('invalid', found.length > 0);
      onChange?.(found.length === 0);
    }

    // The edited ruleset, or null while it has problems.
    function current() {
      try { return Rules.resolve({ defaults: version, settings }); } catch { return null; }
    }
    function load(rules, ruleName = null) {
      version = rules.defaults;
      settings = structuredClone(rules.settings);
      name = ruleName;
      linked = Rules.FIELDS.filter(f => f.end === 'left').every(f => get(f.key) === get(f.key.replace('goals.left.', 'goals.right.')));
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
    return { load, rules: current, get name() { return name; }, refresh };
  }

  const api = { createRulesEditor };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ububallRulesEditor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
