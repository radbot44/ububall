'use strict';
(() => {
  const $ = id => document.getElementById(id), E = ubuEditions;
  const node = (tag, textContent) => Object.assign(document.createElement(tag), { textContent });
  const line = (...children) => {
    const row = node('div', '');
    row.className = 'line';
    row.append(...children);
    return row;
  };
  let csrf, owner, catalog = [], releases = [], selected = [], offset = 0, lastDNA;
  let editing, held, art = {};
  const draft = () => 'ububall:edition-draft:' + owner;
  const mode = () => document.querySelector('input[name=mode]:checked').value;
  const value = id => $(id).value.trim();
  const limit = id => value(id) ? Number(value(id)) : null;
  const notify = message => { $('notice').textContent = message; };
  const size = n => n ?? 'Unlimited';
  function run(button, task) {
    button.onclick = async () => {
      button.disabled = true;
      notify('');
      try { await task(); } catch (error) { notify(error.message); }
      finally { button.disabled = false; }
    };
  }
  async function api(data, file = null) {
    const response = await fetch(file ? '/api/admin/art' : '/api/admin', {
      method: 'POST', headers: { 'Content-Type': file ? 'image/png' : 'application/json', 'X-Ubu-CSRF': csrf },
      body: file || JSON.stringify(data)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Request failed.');
    return result;
  }
  function page(id) {
    for (const button of document.querySelectorAll('[data-page]')) {
      const active = id === button.dataset.page;
      button.setAttribute('aria-pressed', active);
      $(button.dataset.page).hidden = !active;
    }
    if (id === 'codes') history().catch(error => notify(error.message));
  }
  for (const button of document.querySelectorAll('[data-page]')) button.onclick = () => page(button.dataset.page);

  const traitFields = ['Background', 'Eyes', 'Irises', 'Pupils', 'Mouth'].flatMap((part, i) =>
    [['color', 0, 5], ['angle', 5, 3], ['material gate', 8, 5], ['material', 13, 5]]
      .map(([label, start, width]) => [part + ' ' + label, 64 + i * 18 + start, width]));
  traitFields.push(['Mouth width', 178, 10], ['Mouth height', 188, 10], ['Mouth X', 198, 10], ['Mouth Y', 208, 10],
    ['Gaze X', 218, 10], ['Gaze Y', 228, 10], ['Voice instrument', 534, 4], ['Pitch', 538, 6], ['Decay', 544, 4],
    ['Timbre', 548, 2], ['Anthem scale', 550, 3], ['Tempo', 553, 3]);
  const ranges = {};
  function number(label, max, n, change) {
    const input = document.createElement('input');
    Object.assign(input, { type: 'number', min: 0, max, value: n });
    input.setAttribute('aria-label', label);
    input.onchange = () => {
      if (input.value === '' || !input.checkValidity()) { input.reportValidity(); return; }
      change(Number(input.value));
      preview();
    };
    input.required = true;
    return input;
  }
  function fieldRow([key, start, width], bytes, themed) {
    const max = key === 'ability' ? 100 : 2 ** width - 1;
    const label = key[0].toUpperCase() + key.slice(1);
    const row = line(node('span', label + ' (0–' + max + ')'));
    if (themed) {
      ranges[key] ||= [0, max];
      [' minimum', ' maximum'].forEach((suffix, i) => row.append(number(label + suffix, max, ranges[key][i], n => { ranges[key][i] = n; })));
    } else {
      row.append(number(label, max, ubu.read(bytes, start, width), n => {
        const dna = ubu.fromCode(value('dna'));
        E.write(dna, start, width, n);
        $('dna').value = ubu.toCode(dna);
      }));
    }
    return row;
  }
  function controls() {
    const fixed = mode() === 'fixed', themed = mode() === 'themed';
    $('cosmetic-label').hidden = fixed;
    $('template').hidden = !fixed && !$('cosmetic').checked;
    $('sample').hidden = $('keep').hidden = fixed;
    $('mode-note').textContent = fixed ? 'Set Stats · Every copy uses the exact template below.'
      : themed ? 'Set Stats · Set minimums and maximums. Super slots 8–15 repeat 0–7. Repeating a super adds mastery.'
      : 'Random Stats · Each copy gets a fresh roll from the mint. Preview rolls are examples.';
    try {
      const bytes = ubu.fromCode(value('dna'));
      $('traits').replaceChildren(...traitFields.map(f => fieldRow(f, bytes, false)));
      $('stats').hidden = mode() === 'random';
      const fields = themed ? [...E.fields, ['ability']] : E.fields;
      $('stats').replaceChildren(...fields.map(f => fieldRow(f, bytes, themed)));
      preview();
    } catch (e) { notify(e.message); }
  }
  function rule() {
    const type = mode(), template = type === 'fixed' || $('cosmetic').checked ? value('dna') : null;
    const chosen = type === 'themed' ? Object.fromEntries(Object.entries(ranges).filter(([key, [lo, hi]]) =>
      lo !== 0 || hi !== (key === 'ability' ? 100 : 2 ** E.fields.find(f => f[0] === key)[2] - 1))) : {};
    return E.rule({ mode: type, template, ranges: chosen });
  }
  function preview(keepRoll = false) {
    try {
      const rolled = keepRoll && lastDNA ? lastDNA : E.roll(rule(), 512);
      if (!rolled) throw Error('No matching preview. Check your ranges.');
      lastDNA = rolled;
      const model = E.decorate(ubu.decode(ubu.fromCode(rolled)), { name: editing?.spec.name || value('name') || 'New character',
        front: art.front || null, back: art.back || null });
      $('portraits').replaceChildren(ubuRender(model, 'admin-face'), ubuRender.back(model));
      $('kind').textContent = (art.front || art.back ? 'Uboid' : 'Ubu') + ' · ' + ((editing?.spec.rule.mode || mode()) === 'random' ? 'Random Stats' : 'Set Stats');
      syncFaces();
      $('preview-name').textContent = model.parts.fullName;
      $('scores').textContent = 'Ability ' + ability.scoreAbility(model).percentile.toFixed(1) + ' · ' + model.grade + ' (' + model.rating + ') · ' + model.originalName;
      $('warnings').textContent = E.warnings(model).join(' · ');
      const rows = Object.entries(model.stats).map(([key, n]) => {
        const item = node('div', key);
        item.append(node('b', n));
        return item;
      });
      $('roll-stats').replaceChildren(...rows, node('div', 'Supers ' + model.supers.map(id => id % 8).join(' / ')));
      notify('');
    } catch (e) { lastDNA = null; notify(e.message); }
  }
  function fresh() { $('dna').value = ubu.toCode(ubu.randomDNA()); controls(); }
  $('fresh').onclick = fresh;
  $('sample').onclick = () => preview();
  $('keep').onclick = () => {
    if (!lastDNA) return;
    $('dna').value = lastDNA;
    document.querySelector('[value=fixed]').checked = true;
    controls();
  };
  $('cosmetic').onchange = $('dna').onchange = controls;
  $('name').oninput = () => { $('preview-name').textContent = value('name') || 'New character'; };
  for (const input of document.querySelectorAll('[name=mode]')) input.onchange = controls;

  const labels = { front: 'Front', shoot: 'Shot', goal: 'Goal', assist: 'Assist', super: 'Super', save: 'Save', denied: 'Denied' };
  for (const key of E.reactions) {
    labels[key] ||= 'Impact ' + key.slice(6);
    const slot = node('div', '');
    slot.id = key;
    slot.className = 'art-slot';
    slot.append(node('strong', labels[key]));
    $('reaction-slots').append(slot);
    $('copy-target').append(new Option('To ' + labels[key], key));
    $('test-face').append(new Option(labels[key], key));
  }
  const sourceSelect = gameUi.select($('copy-source'));
  const versions = gameUi.select($('revision-list'));
  gameUi.select($('copy-target'));
  const testSelect = gameUi.select($('test-face'));
  function syncFaces() {
    const keys = E.reactions.filter(key => art[key]);
    $('expression-count').textContent = keys.length;
    const from = $('copy-source').value;
    if (art.front) keys.unshift('front');
    $('copy-source').replaceChildren(...keys.map(key => new Option('From ' + labels[key], key)));
    if (keys.includes(from)) $('copy-source').value = from;
    $('copy-face').disabled = $('copy-source').disabled = !keys.length;
    sourceSelect.sync();
    $('test-note').textContent = '';
  }
  function artwork() {
    const expressions = Object.fromEntries(E.reactions.filter(key => art[key]).map(key => [key, art[key]]));
    return E.artworkFields({ front: art.front || null, back: art.back || null, expressions });
  }
  function loadArtwork(data) {
    editor.reset();
    art = { front: data.front, back: data.back, ...data.expressions };
    for (const [key, ref] of Object.entries(art)) if (ref) editor.restore(key, ref);
  }
  function selectReaction(key) {
    $('test-face').value = key;
    testSelect.sync();
    preview(true);
  }
  run($('copy-face'), async () => {
    const from = $('copy-source').value, to = $('copy-target').value;
    if (from === to || !art[from]) return;
    if (art[to] && !await gameUi.confirm({ title: 'Replace ' + labels[to] + '?', message: 'Use the image from ' + labels[from] + '.', confirmLabel: 'Replace' })) return;
    art[to] = art[from];
    editor.copy(from, to);
    selectReaction(to);
  });
  run($('test-play'), async () => {
    const key = $('test-face').value;
    const front = E.reaction(artwork().expressions, key);
    if (!front) { $('test-note').textContent = 'Uses the resting face.'; return; }
    const resting = $('portraits').firstElementChild;
    const [src] = await Promise.all([E.artwork(front, 256), import('./ububall-presentation.js')]);
    if (!src) throw Error('Could not load the expression.');
    if (resting !== $('portraits').firstElementChild) return;
    const model = E.decorate(ubu.decode(ubu.fromCode(lastDNA)), { name: labels[key], front });
    const face = ubuRender({ ...model, artwork: { front: src } }, 'admin-face');
    const { PLAY_FACES, IMPACT_FACES } = ububallPresentation;
    const ms = Math.round((PLAY_FACES[key] || IMPACT_FACES[Number(key.slice(6))].hold) * 1000);
    $('test-note').textContent = labels[key] + ' · ' + ms + ' ms' + (art[key] ? '' : ' · Fallback');
    resting.replaceWith(face);
    await new Promise(resolve => setTimeout(resolve, ms));
    face.replaceWith(resting);
  });
  const editor = createArtworkEditor({
    upload: async blob => (await api(null, blob)).hash,
    change(field, reference, thumbnail) {
      if (field === 'wrapper') {
        art.wrapper = reference;
        if (held) held.art.wrapper = reference;
        $('wrapper-preview').hidden = !reference;
        $('wrapper-preview').src = thumbnail || '';
      } else {
        art[field] = reference;
        if (E.reactions.includes(field)) selectReaction(field);
        else preview(true);
      }
    }
  });
  function character() {
    return { action: 'edition', name: value('name'), supply: limit('supply'), ...artwork(), rule: rule() };
  }
  run($('draft'), () => {
    localStorage.setItem(draft(), JSON.stringify(character()));
    notify('Saved this draft on this device.');
  });
  function restore() {
    const saved = JSON.parse(localStorage.getItem(draft()) || 'null');
    if (!saved) { fresh(); return; }
    $('name').value = saved.name;
    $('supply').value = saved.supply ?? '';
    loadArtwork(saved);
    document.querySelector('[name=mode][value=' + saved.rule.mode + ']').checked = true;
    $('cosmetic').checked = Boolean(saved.rule.template);
    $('dna').value = saved.rule.template || ubu.toCode(ubu.randomDNA());
    Object.assign(ranges, saved.rule.ranges);
    controls();
  }
  const select = gameUi.select($('release-select'));
  async function refresh(release = $('release-select').value) {
    const data = await api({ action: 'list' });
    catalog = data.editions;
    releases = data.releases;
    $('catalog').replaceChildren(...catalog.map(r => {
      const edit = node('button', 'Edit art');
      edit.className = 'quiet';
      run(edit, () => editArtwork(r));
      return line(node('span', r.spec.name + ' · ' + r.spec.rule.mode), node('strong', r.minted + ' / ' + size(r.spec.supply)), edit);
    }));
    $('pick').replaceChildren(...catalog.map(r => {
      const label = node('label', ' ' + r.spec.name + ' · ' + r.minted + ' / ' + size(r.spec.supply));
      const input = document.createElement('input');
      input.type = 'checkbox'; input.checked = selected.includes(r.id);
      input.disabled = r.spec.supply === r.minted;
      input.onchange = () => {
        if (input.checked && selected.length >= 5) { input.checked = false; notify('A pack holds up to five characters.'); return; }
        selected = input.checked ? [...selected, r.id] : selected.filter(key => key !== r.id);
        packPreview();
      };
      label.prepend(input);
      return label;
    }));
    $('release-select').replaceChildren(...releases.map(r => new Option(r.spec.name + ' · ' + r.id.slice(0, 6), r.id)));
    if (releases.some(r => r.id === release)) $('release-select').value = release;
    select.sync();
    packPreview();
  }
  function revisionMode(active) {
    for (const key of ['identity', 'generation', 'sample-info', 'published']) $(key).hidden = active;
    $('revision').hidden = !active;
    $('expressions').open = active;
    preview(true);
    $('design').scrollIntoView({ block: 'start' });
  }
  async function editArtwork(row) {
    const data = await api({ action: 'artwork', id: row.id });
    if (editing) return;
    held = { art, slots: editor.snapshot(), lastDNA };
    editing = { ...row, base: data.current };
    $('revision-label').textContent = 'Editing artwork · Latest v' + data.current;
    $('revision-name').textContent = row.spec.name;
    $('revision-list').replaceChildren(...Array.from({ length: data.current }, (_, i) =>
      new Option('Version ' + (data.current - i), data.current - i)));
    versions.sync();
    lastDNA = E.roll(row.spec.rule, 512) || row.spec.rule.template || ubu.toCode(ubu.randomDNA());
    loadArtwork(data);
    art.wrapper = held.art.wrapper;
    revisionMode(true);
  }
  function exitRevision() {
    editor.reset(held.slots);
    art = held.art;
    lastDNA = held.lastDNA;
    editing = held = null;
    revisionMode(false);
  }
  $('revision-cancel').onclick = exitRevision;
  run($('revision-load'), async () => {
    const version = Number($('revision-list').value), target = editing;
    if (!await gameUi.confirm({ title: 'Load version ' + version + '?', message: 'This replaces your unpublished artwork edits.', confirmLabel: 'Load' })) return;
    const data = await api({ action: 'artwork', id: target.id, version });
    if (editing !== target) return;
    loadArtwork(data);
    art.wrapper = held.art.wrapper;
    preview(true);
    notify('Loaded v' + version + '. Publish to make this the latest artwork.');
  });
  run($('revision-save'), async () => {
    const target = editing;
    const fields = artwork();
    if (!await gameUi.confirm({ title: 'Publish artwork v' + (target.base + 1) + '?',
      message: 'Update ' + target.spec.name + ' for everyone following the latest artwork. Earlier versions remain available.', confirmLabel: 'Publish artwork' })) return;
    const result = await api({ action: 'revise', id: target.id, base: target.base, ...fields });
    if (target === editing) exitRevision();
    notify('Published ' + target.spec.name + ' artwork v' + result.version + '.');
  });
  run($('publish'), async () => {
    const spec = character();
    E.name(spec.name);
    if (!lastDNA || document.querySelector('#design input:invalid')) throw Error('Check the DNA and stat ranges.');
    const warnings = E.warnings(ubu.decode(ubu.fromCode(lastDNA)));
    if (!await gameUi.confirm({ title: 'Publish ' + spec.name + '?', confirmLabel: 'Publish',
      message: [size(spec.supply) + ' copies · ' + (spec.rule.mode === 'random' ? 'Random Stats' : 'Set Stats'),
        ...warnings, 'The name, supply and DNA rules will be permanent. You can update the artwork later.'].join('. ') })) return;
    await api(spec);
    localStorage.removeItem(draft());
    await refresh();
    notify('Published ' + spec.name + '. You can now add it to packs.');
  });
  function find(key) { return catalog.find(r => r.id === key); }
  function available(items, cap, opened = 0) {
    const counts = items.map(find).filter(r => r.spec.supply).map(r => r.spec.supply - r.minted);
    if (cap) counts.push(cap - opened);
    return counts.length ? Math.min(...counts) + ' remaining' : 'Unlimited claims';
  }
  function packPreview() {
    $('pack-name').textContent = value('release-name') || 'New pack';
    $('order').replaceChildren(...selected.map(key => node('li', find(key).spec.name)));
    $('remaining').textContent = selected.length ? available(selected, limit('pack-cap')) : 'Choose one to five characters.';
  }
  $('release-name').oninput = $('pack-cap').oninput = packPreview;
  run($('release'), async () => {
    const spec = { action: 'pack', name: E.name(value('release-name')), items: selected, cap: limit('pack-cap'),
      repeat: $('repeat').checked, wrapper: art.wrapper || null };
    if (!selected.length) throw Error('Choose at least one character.');
    if (!await gameUi.confirm({ title: 'Publish ' + spec.name + '?', message: $('remaining').textContent +
      '. This locks the lineup, wrapper and account rules.', confirmLabel: 'Publish pack' })) return;
    const result = await api(spec);
    selected = [];
    await refresh(result.id);
    page('codes');
    notify('Pack published.');
  });

  function hideCodes() { $('output').hidden = true; $('generated').value = ''; }
  $('clear').onclick = hideCodes;
  $('code').oninput = () => {
    $('count').disabled = Boolean(value('code'));
    if (value('code')) $('count').value = 1;
  };
  $('release-select').onchange = () => { hideCodes(); offset = 0; history().catch(e => notify(e.message)); };
  run($('generate'), async () => {
    const result = await api({ action: 'codes', release: value('release-select'), cap: limit('uses'), count: limit('count'),
      sensitive: $('sensitive').checked, text: value('code'), target: value('target') || null,
      expires: value('expiry') ? Math.floor(Date.parse(value('expiry')) / 1000) : null });
    $('code').value = '';
    $('count').disabled = false;
    $('generated').value = result.codes.map(c => c.text).join('\n');
    $('code-ids').textContent = 'Code IDs in the same order · ' + result.codes.map(c => c.id.slice(0, 8)).join(' · ');
    $('output').hidden = false;
    offset = 0;
    await history();
  });
  run($('copy'), async () => { await navigator.clipboard.writeText($('generated').value); notify('Codes copied.'); });
  async function history() {
    const release = value('release-select'), pack = releases.find(r => r.id === release);
    $('generate').disabled = !pack;
    $('claims-left').textContent = pack ? pack.opened + ' opened · ' + available(pack.spec.items, pack.spec.cap, pack.opened) : 'Publish a pack first.';
    if (!pack) return;
    const result = await api({ action: 'history', release, offset });
    if (release !== value('release-select')) return;
    $('issued').replaceChildren(...result.codes.map(c => {
      const button = node('button', c.disabled ? 'Disabled' : 'Disable');
      button.disabled = Boolean(c.disabled);
      run(button, async () => {
        if (!await gameUi.confirm({ title: 'Disable this code?', message: c.id, confirmLabel: 'Disable' })) return;
        await api({ action: 'disable', id: c.id });
        await history();
      });
      const info = [c.id.slice(0, 8), c.uses + ' / ' + size(c.cap), c.target, c.sensitive ? 'Case-sensitive' : '',
        c.expires && new Date(c.expires * 1000).toLocaleString()].filter(Boolean);
      return line(node('span', info.join(' · ')), button);
    }));
    $('history').replaceChildren(...result.claims.map(c => line(node('span', [
      c.code.slice(0, 8), c.owner, new Date(c.claimed * 1000).toLocaleString(),
      ...c.numbers.map(n => find(n.edition).spec.name + ' #' + n.number)
    ].join(' · ')))));
    $('prev').disabled = !offset;
    $('next').disabled = Math.max(result.codes.length, result.claims.length) < 100;
  }
  $('prev').onclick = () => { offset = Math.max(0, offset - 100); history().catch(e => notify(e.message)); };
  $('next').onclick = () => { offset += 100; history().catch(e => notify(e.message)); };
  run($('reload'), async () => { await refresh(); await history(); });
  async function start() {
    const session = await (await fetch('/api/session')).json();
    if (!session.admin) throw Error('Sign in with an administrator account.');
    csrf = session.csrf; owner = session.owner;
    await refresh();
    page('design');
    restore();
  }
  start().catch(error => notify(error.message));
})();
