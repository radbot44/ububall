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
  const art = {}, draft = () => 'ububall:edition-draft:' + owner;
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
  function preview() {
    try {
      const rolled = E.roll(rule(), 512);
      if (!rolled) throw Error('No matching preview. Check your ranges.');
      lastDNA = rolled;
      const model = E.decorate(ubu.decode(ubu.fromCode(rolled)), { name: value('name') || 'New character',
        front: art.front || null, back: art.back || null });
      $('portraits').replaceChildren(ubuRender(model, 'admin-face'), ubuRender.back(model));
      $('kind').textContent = (art.front || art.back ? 'Uboid' : 'Ubu') + ' · ' + (mode() === 'random' ? 'Random Stats' : 'Set Stats');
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
  $('sample').onclick = preview;
  $('keep').onclick = () => {
    if (!lastDNA) return;
    $('dna').value = lastDNA;
    document.querySelector('[value=fixed]').checked = true;
    controls();
  };
  $('cosmetic').onchange = $('dna').onchange = controls;
  $('name').oninput = () => { $('preview-name').textContent = value('name') || 'New character'; };
  for (const input of document.querySelectorAll('[name=mode]')) input.onchange = controls;

  for (const field of ['front', 'back', 'wrapper']) {
    const input = $(field);
    const clear = node('button', 'Remove');
    clear.className = 'quiet';
    clear.hidden = true;
    input.after(clear);
    clear.onclick = event => {
      event.preventDefault();
      input.value = '';
      delete art[field];
      clear.hidden = true;
      if (field === 'wrapper') $('wrapper-preview').hidden = true;
      else preview();
    };
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      const button = $(field === 'wrapper' ? 'release' : 'publish');
      input.disabled = clear.disabled = true;
      button.disabled = true;
      try {
        if (!['image/png', 'image/webp'].includes(file.type)) throw Error('Choose a PNG or WebP.');
        const bitmap = await createImageBitmap(file);
        if (bitmap.width !== bitmap.height) { bitmap.close(); throw Error('Use a square image.'); }
        const canvas = document.createElement('canvas');
        try {
          const images = [];
          for (const width of field === 'wrapper' ? [1024] : [1024, 256, 64]) {
            const size = Math.min(width, bitmap.width);
            if (canvas.width === size && images.length) { images.push(images.at(-1)); continue; }
            canvas.width = canvas.height = size;
            canvas.getContext('2d').drawImage(bitmap, 0, 0, size, size);
            const blob = await new Promise(done => canvas.toBlob(done, 'image/png'));
            if (!blob) throw Error('Could not prepare image.');
            images.push((await api(null, blob)).hash);
          }
          art[field] = images.join('.');
          clear.hidden = false;
        } finally { bitmap.close(); }
        if (field === 'wrapper') {
          $('wrapper-preview').src = await E.artwork(art.wrapper);
          $('wrapper-preview').hidden = false;
        } else preview();
      } catch (e) { input.value = ''; notify(e.message); }
      finally {
        input.disabled = clear.disabled = false;
        button.disabled = ['front', 'back', 'wrapper'].some(k => $(k).disabled && (k === 'wrapper') === (field === 'wrapper'));
      }
    };
  }
  function character() {
    return { action: 'edition', name: value('name'), supply: limit('supply'), front: art.front || null, back: art.back || null, rule: rule() };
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
    art.front = saved.front; art.back = saved.back;
    for (const key of ['front', 'back']) $(key).nextElementSibling.hidden = !art[key];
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
    $('catalog').replaceChildren(...catalog.map(r => line(node('span', r.spec.name + ' · ' + r.spec.rule.mode), node('strong', r.minted + ' / ' + size(r.spec.supply)))));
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
  run($('publish'), async () => {
    const spec = character();
    E.name(spec.name);
    if (!lastDNA || document.querySelector('#design input:invalid')) throw Error('Check the DNA and stat ranges.');
    const warnings = E.warnings(ubu.decode(ubu.fromCode(lastDNA)));
    if (!await gameUi.confirm({ title: 'Publish ' + spec.name + '?', confirmLabel: 'Publish',
      message: [size(spec.supply) + ' copies · ' + (spec.rule.mode === 'random' ? 'Random Stats' : 'Set Stats'),
        ...warnings, 'The artwork, supply and DNA rules will be permanent.'].join('. ') })) return;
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
