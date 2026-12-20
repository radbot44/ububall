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
    const response = await fetch(file ? (file.type === 'audio/wav' ? '/api/admin/audio' : '/api/admin/art') : '/api/admin', {
      method: 'POST', headers: { 'Content-Type': file?.type || 'application/json', 'X-Ubu-CSRF': csrf },
      body: file || JSON.stringify(data)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Request failed.');
    return result;
  }
  function page(id) {
    audio.stop();
    if (id !== 'packs') studio.stop(); else studio.render();
    for (const button of document.querySelectorAll('[data-page]')) {
      const active = id === button.dataset.page;
      button.setAttribute('aria-pressed', active);
      $(button.dataset.page).hidden = !active;
    }
    if (id === 'codes') history().catch(error => notify(error.message));
  }
  for (const button of document.querySelectorAll('[data-page]')) button.onclick = () => page(button.dataset.page);

  let baseDNA, previewID, shownModel, hideImages = false;
  const designer = createDesigner({ preview: () => preview(true), notify, run });
  const audio = createAudioEditor({ upload: file => api(null, file), notify, run });
  const supers = ububallPhysics.SUPERS;
  run($('copy-template'), async () => {
    await navigator.clipboard.writeText(ubu.toCode(ubu.fromCode(value('dna'))));
    notify('Copied template DNA.');
  });
  $('show-base').onclick = () => { hideImages = !hideImages; preview(true); };
  function superMenu(label, n, change) {
    const select = document.createElement('select');
    select.setAttribute('aria-label', label);
    for (let i = 0; i < 16; i++) select.append(new Option(i + ' · ' + supers[i % 8].name, i));
    select.value = n;
    select.onchange = () => { change(Number(select.value)); preview(); };
    return select;
  }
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
    const control = key.startsWith('super') ? (label, max, n, change) => superMenu(label, n, change) : number;
    if (themed) {
      ranges[key] ||= [0, max];
      [' minimum', ' maximum'].forEach((suffix, i) => row.append(control(label + suffix, max, ranges[key][i], n => { ranges[key][i] = n; })));
    } else {
      row.append(control(label, max, ubu.read(bytes, start, width), n => {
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
    $('keep').hidden = fixed;
    $('mode-note').textContent = fixed ? 'Set Stats · Fixed gameplay from the template. Appearance and sound controls can override individual fields.'
      : themed ? 'Set Stats · Set minimums and maximums. Super slots 8–15 repeat 0–7. Repeating a super adds mastery.'
      : 'Random Stats · Each copy gets a fresh roll from the mint. Preview rolls are examples.';
    $('gameplay').hidden = mode() === 'random';
    try {
      const bytes = fixed || $('cosmetic').checked ? ubu.fromCode(value('dna')) : null;
      $('stat-help').textContent = (themed ? 'Set each minimum and maximum. ' : 'Set exact values. ') + 'Repeating a super increases mastery. Slots 8–15 repeat 0–7.';
      const fields = themed ? [...E.fields, ['ability']] : fixed ? E.fields : [];
      $('stats').replaceChildren(...fields.map(f => fieldRow(f, bytes, themed)));
      $('stats').querySelectorAll('select').forEach(s => gameUi.select(s));
      preview();
    } catch (e) {
      baseDNA = lastDNA = null;
      $('stats').replaceChildren();
      notify(e.message);
    }
  }
  function rule() {
    const type = mode(), template = type === 'fixed' || $('cosmetic').checked ? value('dna') : null;
    if (template === '') throw Error('Enter a DNA template.');
    const chosen = type === 'themed' ? Object.fromEntries(Object.entries(ranges).filter(([key, [lo, hi]]) =>
      lo !== 0 || hi !== (key === 'ability' ? 100 : 2 ** E.fields.find(f => f[0] === key)[2] - 1))) : {};
    return E.rule({ mode: type, template, ranges: chosen, design: designer.getDesign() });
  }
  function preview(keepRoll = false) {
    try {
      if (!keepRoll || !baseDNA) {
        baseDNA = null;
        baseDNA = editing ? E.roll(editing.spec.rule, 512) : E.roll({ ...rule(), design: undefined }, 512);
        previewID = crypto.randomUUID();
      }
      if (!baseDNA) throw Error('No matching preview. Check your ranges.');
      const design = designer.getDesign(), coat = designer.coat();
      const projected = E.appearance({ id: previewID, design, coat, name: editing?.spec.name || value('name') || 'New character',
        front: art.front || null, back: art.back || null });
      const bytes = ubu.fromCode(baseDNA);
      E.mintDesign(bytes, projected.design);
      lastDNA = ubu.toCode(bytes);
      const model = E.decorate(ubu.decode(bytes), { ...projected, design: undefined });
      shownModel = model;
      designer.sync(model, bytes);
      const rendered = hideImages ? ubu.decode(bytes) : model;
      $('show-base').hidden = !art.front && !art.back;
      $('show-base').textContent = hideImages ? 'Show images' : 'Hide images';
      $('portraits').replaceChildren(ubuRender(rendered, 'admin-face'), ubuRender.back(rendered));
      const active = ubu.PARTS.filter(part => model.attributes[part].texture);
      const finishes = active.map(part => model.attributes[part].texture);
      $('material-preview').textContent = active.length + (active.length === 1 ? ' finished part' : ' finished parts') +
        ' · ' + new Set(finishes).size + ' distinct' +
        (active.length ? ' · ' + active.map((part, i) => part + ' (' + finishes[i] + ')').join(', ') : '');
      const score = m => rarity.scoreRarity(m).percentile.toFixed(2);
      $('rarity-preview').textContent = editing ? 'Sample DNA rarity ' + score(ubu.decode(ubu.fromCode(baseDNA))) + ' · Appearance ' + score(model)
        : 'Preview rarity ' + score(model) + ' / 100';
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
      const mastery = [...new Set(model.supers.map(id => id % 8))].map(id =>
        supers[id].name + ' ×' + model.supers.filter(n => n % 8 === id).length).join(' · ');
      $('mastery').textContent = mastery;
      $('roll-stats').replaceChildren(...rows, node('div', mastery));
      notify('');
    } catch (e) { lastDNA = null; notify(e.message); }
  }
  function fresh() { $('dna').value = ubu.toCode(ubu.randomDNA()); controls(); }
  $('fresh').onclick = fresh;
  $('sample').onclick = () => preview();
  $('keep').onclick = () => {
    if (!lastDNA) return;
    $('dna').value = lastDNA;
    designer.reset(null, designer.coat());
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
    return E.artworkFields({ front: art.front || null, back: art.back || null, expressions,
      coat: designer.coat(), clip: audio.get(), design: editing ? designer.getDesign() : undefined });
  }
  function loadArtwork(data) {
    editor.reset();
    designer.reset(data.rule?.design || data.design, data.coat);
    audio.reset(data.clip);
    hideImages = false;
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
    const model = { ...shownModel, edition: { ...shownModel.edition, front } };
    const face = ubuRender({ ...model, artwork: { front: src } }, 'admin-face');
    const { PLAY_FACES, IMPACT_FACES } = ububallPresentation;
    const ms = Math.round((PLAY_FACES[key] || IMPACT_FACES[Number(key.slice(6))].hold) * 1000);
    $('test-note').textContent = labels[key] + ' · ' + ms + ' ms' + (art[key] ? '' : ' · Fallback');
    resting.replaceWith(face);
    await new Promise(resolve => setTimeout(resolve, ms));
    face.replaceWith(resting);
  });
  async function downloadPNG(reference, title, key) {
    // Request the first digest explicitly. Never export the preview or re-encode.
    const href = await E.artwork(reference?.split('.')[0]);
    if (!href) throw Error('Could not load the full-size PNG. Try again.');
    const link = document.createElement('a');
    const name = (title || 'Uboid').replace(/[^\p{L}\p{N}_-]+/gu, '-');
    link.download = name + '-' + key + '.png';
    link.href = href;
    document.body.append(link);
    link.click();
    link.remove();
  }
  const editor = createArtworkEditor({
    bindDownload(button, key) {
      run(button, () => downloadPNG(art[key], key === 'wrapper' ? value('release-name') : editing?.spec.name || value('name'), key));
    },
    upload: async blob => (await api(null, blob)).hash,
    change(field, reference, thumbnail) {
      if (field === 'wrapper') {
        art.wrapper = reference;
        if (held) held.art.wrapper = reference;
        if (reference) notify('Image ready. Choose Add image or Use as background.');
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
  const studio = createPackStudio({api,notify,run,refresh,getImage:()=>art.wrapper,downloadPNG,getCount:()=>selected.length});
  const sharing = createDistribution({run,notify,cardArtwork:studio.cardArtwork});
  const select = gameUi.select($('release-select'));
  async function refresh(release = $('release-select').value) {
    const data = await api({ action: 'list' });
    catalog = data.editions;
    releases = data.releases;
    studio.catalog(releases);
    $('recover-code').disabled = !data.recovery;
    if (!data.recovery) $('recover-code').checked = false;
    $('recovery-info').textContent = data.recovery ? 'Leave unchecked for one-time display.' : 'Encrypted recovery needs a server recovery key. Only hashes will be saved.';
    $('catalog').replaceChildren(...catalog.map(r => {
      const edit = node('button', 'Edit design');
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
    for (const key of ['identity', 'generation', 'publish-actions', 'sample-info', 'published']) $(key).hidden = active;
    $('revision').hidden = !active;
    $('expressions').open = false;
    preview(true);
    $('design').scrollIntoView({ block: 'start' });
  }
  async function editArtwork(row) {
    const data = await api({ action: 'artwork', id: row.id });
    if (editing) return;
    held = { art, slots: editor.snapshot(), lastDNA, baseDNA, previewID, design: designer.getDesign(),
      coat: designer.coat(), clip: audio.get() };
    editing = { ...row, base: data.current };
    $('revision-label').textContent = 'Editing design · Latest v' + data.current;
    $('revision-name').textContent = row.spec.name;
    $('revision-list').replaceChildren(...Array.from({ length: data.current }, (_, i) =>
      new Option('Version ' + (data.current - i), data.current - i)));
    versions.sync();
    baseDNA = E.roll(row.spec.rule, 512) || row.spec.rule.template || ubu.toCode(ubu.randomDNA());
    previewID = crypto.randomUUID();
    loadArtwork(data);
    art.wrapper = held.art.wrapper;
    revisionMode(true);
  }
  function exitRevision() {
    editor.reset(held.slots);
    art = held.art;
    lastDNA = held.lastDNA;
    baseDNA = held.baseDNA;
    previewID = held.previewID;
    designer.reset(held.design, held.coat);
    audio.reset(held.clip);
    hideImages = false;
    editing = held = null;
    revisionMode(false);
  }
  $('revision-cancel').onclick = exitRevision;
  run($('revision-load'), async () => {
    const version = Number($('revision-list').value), target = editing;
    if (!await gameUi.confirm({ title: 'Load version ' + version + '?', message: 'This replaces your unpublished design edits.', confirmLabel: 'Load' })) return;
    const data = await api({ action: 'artwork', id: target.id, version });
    if (editing !== target) return;
    loadArtwork(data);
    art.wrapper = held.art.wrapper;
    preview(true);
    notify('Loaded v' + version + '. Publish to make this the latest version.');
  });
  run($('revision-save'), async () => {
    const target = editing;
    const fields = artwork();
    if (!lastDNA || document.querySelector('#designer input:invalid')) throw Error('Check the design settings.');
    if (!await gameUi.confirm({ title: 'Publish revision v' + (target.base + 1) + '?',
      message: 'Update ' + target.spec.name + ' for everyone following the latest version. Earlier versions remain available.', confirmLabel: 'Publish revision' })) return;
    const result = await api({ action: 'revise', id: target.id, base: target.base, ...fields });
    if (target === editing) exitRevision();
    notify('Published ' + target.spec.name + ' version ' + result.version + '.');
  });
  run($('publish'), async () => {
    const spec = character();
    E.name(spec.name);
    if (!lastDNA || document.querySelector('#designer input:invalid, #stats input:invalid')) throw Error('Check the DNA and stat ranges.');
    const warnings = E.warnings(ubu.decode(ubu.fromCode(lastDNA)));
    if (!await gameUi.confirm({ title: 'Publish ' + spec.name + '?', confirmLabel: 'Publish',
      message: [size(spec.supply) + ' copies · ' + (spec.rule.mode === 'random' ? 'Random Stats' : 'Set Stats'),
        ...warnings, 'The name, supply and DNA rules will be permanent. You can revise appearance and audio later.'].join('. ') })) return;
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
    studio.render();
    $('order').replaceChildren(...selected.map(key => node('li', find(key).spec.name)));
    $('remaining').textContent = selected.length ? available(selected, limit('pack-cap')) : 'Choose one to five characters.';
  }
  $('release-name').oninput = $('pack-cap').oninput = packPreview;
  run($('release'), async () => {
    const spec = { action: 'pack', name: E.name(value('release-name')), items: selected, cap: limit('pack-cap'),
      repeat: $('repeat').checked, wrapper: null, preview: $('public-pack').checked, social: value('pack-social') };
    if (!selected.length) throw Error('Choose at least one character.');
    if (!await gameUi.confirm({ title: 'Publish ' + spec.name + '?', message: $('remaining').textContent +
      '. This locks the lineup, visibility and account rules. The wrapper stays editable.', confirmLabel: 'Publish pack' })) return;
    $('packs').inert = true;
    let result;
    try { result = await api({...spec,...await studio.fields(spec.name)}); }
    finally { $('packs').inert = false; }
    selected = [];
    await refresh(result.id);
    page('codes');
    notify('Pack published.');
  });

  function hideCodes() { sharing.clear(); $('output').hidden = true; $('generated').value = ''; }
  $('clear').onclick = hideCodes;
  $('code').oninput = () => {
    $('count').disabled = Boolean(value('code'));
    if (value('code')) $('count').value = 1;
  };
  $('release-select').onchange = () => { hideCodes(); offset = 0; history().catch(e => notify(e.message)); };
  run($('generate'), async () => {
    const release = value('release-select'), recover = $('recover-code').checked;
    const result = await api({ action: 'codes', release, recover, cap: limit('uses'), count: limit('count'),
      sensitive: $('sensitive').checked, text: value('code'), target: value('target') || null,
      expires: value('expiry') ? Math.floor(Date.parse(value('expiry')) / 1000) : null });
    $('code').value = '';
    $('count').disabled = false;
    sharing.show(releases.find(r=>r.id===release),result.codes,recover);
    offset = 0;
    await history();
  });
  run($('copy'), async () => { await navigator.clipboard.writeText($('generated').value); notify('Codes copied.'); });
  run($('download-wrapper'), () => {
    const pack = releases.find(r => r.id === value('release-select'));
    return downloadPNG(pack.poster || pack.spec.wrapper, pack.spec.name, 'wrapper');
  });
  async function history() {
    const release = value('release-select'), pack = releases.find(r => r.id === release);
    $('download-wrapper').hidden = !pack?.poster && !pack?.spec.wrapper;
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
      const row = line(node('span', info.join(' · ')), button);
      if (c.recoverable) {
        const recover = node('button','Recover');
        recover.className = 'quiet';
        run(recover,async () => {
          const code = await api({action:'recover',release,id:c.id});
          if (release !== value('release-select')) return;
          sharing.show(pack,[code],true);
          $('output').scrollIntoView({block:'center'});
        });
        row.append(recover);
      }
      return row;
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
