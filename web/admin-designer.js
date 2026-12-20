'use strict';

// Absent values inherit the normal roll (or the selected template), -1
// requests a fresh value, and a concrete value locks just that field.
function createDesigner({ preview, notify, run }) {
  const $ = id => document.getElementById(id), E = ubuEditions, A = ubuAudio;
  const rows = new Map(), finishes = [], allowed = [], notes = [];
  const title = text => text.replaceAll('-', ' ').replace(/^./, ch => ch.toUpperCase());
  const textures = ubu.TEXTURES.map(title);
  const element = (tag, text = '') => Object.assign(document.createElement(tag), { textContent: text });
  const line = label => {
    const row = element('div');
    row.className = 'line trait';
    row.append(element('span', label));
    return row;
  };
  let values = {}, shown, currentVoice;
  function menu(native, choices, label) {
    native.setAttribute('aria-label', label);
    native.replaceChildren(...choices.map((text, i) => new Option(text, i)));
    return gameUi.select(native);
  }
  function add(parent, label, bit, choices, flag = false) {
    const width = E.widths[bit], max = 2 ** width - 1;
    const row = line(label), input = element(choices || flag ? 'select' : 'input');
    input.setAttribute('aria-label', label);
    row.append(input);
    parent.append(row);
    const picker = input.tagName === 'SELECT' ? menu(input, flag ? ['Off', 'On'] : choices, label) : null;
    if (!picker) Object.assign(input, { type: 'number', min: 0, max, required: true });
    const lock = element('button');
    lock.type = 'button';
    lock.className = 'quiet trait-mode';
    lock.title = 'Cycle between automatic, locked and random for each copy';
    row.append(lock);
    const read = () => ubu.read(shown, bit, width);
    function sync() {
      const v = values[bit] >= 0 ? values[bit] : read();
      input.value = flag ? Number(v === max) : v;
      picker?.sync();
      lock.textContent = values[bit] === undefined ? 'Auto' : values[bit] < 0 ? 'Random' : 'Locked';
      lock.dataset.mode = lock.textContent;
      lock.setAttribute('aria-label', label + ' · ' + lock.textContent);
      if (choices === colors) row.style.setProperty('--swatch', ubu.PALETTE[v][1]);
    }
    if (choices === colors) row.classList.add('color-row');
    input.onchange = () => {
      if (!input.reportValidity()) return;
      values[bit] = flag ? Number(input.value) * max : Number(input.value);
      preview();
    };
    lock.onclick = () => {
      if (values[bit] === undefined) values[bit] = read();
      else if (values[bit] === -1) delete values[bit];
      else values[bit] = -1;
      preview();
    };
    rows.set(bit, { sync, input, row });
    return row;
  }
  const colors = ubu.PALETTE.map(p => p[0]);
  const angles = Array.from({ length: 8 }, (_, i) => i * 45 + '°');
  function countsChanged() {
    $('use-counts').checked = true;
    preview();
  }
  for (const [i, part] of ubu.PARTS.entries()) {
    const name = title(part), start = 64 + i * 18;
    $('parts').append(element('h3', name));
    const row = line('Finish'), pick = element('select');
    row.append(pick);
    $('parts').append(row);
    const select = menu(pick, ['Any', 'Matte', 'Random special', ...textures], name + ' material');
    pick.onchange = countsChanged;
    row.append(studioUI.action('Swatches',()=>studioUI.materials(Number(pick.value)-3,index=>{
      pick.value=index+3; select.sync(); countsChanged();
    })));
    finishes.push({ pick, select });
    add($('parts'), name + ' color', start, colors);
    add($('parts'), name + ' angle', start + 5, angles);
  }
  for (const name of textures) {
    const label = element('label'), input = element('input');
    input.type = 'checkbox';
    input.onchange = countsChanged;
    label.append(input, ' ' + name);
    $('allowed').append(label);
    allowed.push(input);
  }
  for (const id of ['allow-all', 'allow-none']) $(id).onclick = () => {
    allowed.forEach(input => { input.checked = id === 'allow-all'; });
    countsChanged();
  };
  for (const id of ['total-min','total-max','distinct-min','distinct-max','repeat-material']) $(id).onchange = countsChanged;
  $('use-counts').onchange = () => preview();
  const materialOptions = ['auto', 'matte', 'special', ...textures.keys()];
  function setMaterials(m) {
    $('use-counts').checked = !!m;
    for (const key of ['total', 'distinct']) {
      $(key + '-min').value = m?.[key][0] ?? 0;
      $(key + '-max').value = m?.[key][1] ?? 5;
    }
    $('repeat-material').checked = m?.repeat ?? true;
    allowed.forEach((input, i) => { input.checked = !m || m.allow.includes(i); });
    finishes.forEach(({ pick, select }, i) => {
      pick.value = m ? materialOptions.indexOf(m.parts[i]) : 0;
      select.sync();
    });
  }
  function getDesign() {
    const result = { values: { ...values } };
    if ($('use-counts').checked) {
      const range = key => [$(key + '-min').valueAsNumber, $(key + '-max').valueAsNumber];
      result.materials = { parts: finishes.map(({ pick }) => materialOptions[pick.value]),
        allow: allowed.flatMap((input, i) => input.checked ? [i] : []),
        total: range('total'), distinct: range('distinct'), repeat: $('repeat-material').checked };
    }
    return result.materials || Object.keys(values).length ? E.design(result) : undefined;
  }
  const coatPicker = menu($('coat-material'), ['No overlay', ...textures], 'Image material');
  $('coat-material').parentElement.append(studioUI.action('Swatches',()=>studioUI.materials(Number($('coat-material').value)-1,i=>{
    $('coat-material').value=i+1; coatPicker.sync(); preview(true);
  })));
  for (const id of ['coat-material', 'coat-angle', 'coat-intensity']) $(id).onchange = () => preview(true);
  function coat() {
    return Number($('coat-material').value) ? { material: Number($('coat-material').value) - 1,
      angle: $('coat-angle').valueAsNumber, intensity: $('coat-intensity').valueAsNumber } : undefined;
  }

  function pairs(host, bit, label) {
    host.append(element('p', 'An enabled top or bottom pair takes priority over all individual ' + label + ' switches.'));
    ['Top pair','Bottom pair','Top left','Top right','Bottom left','Bottom right'].forEach((s, i) =>
      add(host, s + ' ' + label, bit + i * 4, null, true));
  }
  const eyes = $('eyes'), mouth = $('mouth');
  add(eyes, 'Gaze X', 218);
  add(eyes, 'Gaze Y', 228);
  add(eyes, 'Flip left X', 238, null, true);
  add(eyes, 'Flip left Y', 248, null, true);
  pairs(eyes, 258, 'lid');
  ['Top angle', 'Top depth', 'Bottom angle', 'Bottom depth'].forEach((s, i) => add(eyes, s, 282 + 10 * i));
  add(eyes, 'Flip left angle', 322, null, true);
  add(eyes, 'Flip left depth', 332, null, true);
  pairs(mouth, 154, 'corner');
  ['Width','Height','Position X','Position Y'].forEach((s, i) => add(mouth, s, 178 + 10 * i));
  ['Top left','Top right','Bottom left','Bottom right'].forEach((s, i) => add(mouth, s + ' curve', 342 + 2 * i, null, true));
  add(mouth, 'Lip notch', 350, null, true);
  add(mouth, 'Horizontal cut', 356, null, true);
  add(mouth, 'Opening width', 362);
  add(mouth, 'Curved notch', 372, null, true);

  const voice = $('voice-fields'), band = $('band');
  add(voice, 'Instrument', 534, A.INSTRUMENTS);
  add(voice, 'Root pitch', 538, Array.from({ length: 64 }, (_, n) => A.noteName(A.midiNote(n))));
  add(voice, 'Decay', 544, Array.from({ length: 16 }, (_, n) => A.decaySeconds(n).toFixed(2) + ' s'));
  add(voice, 'Timbre', 548, ['1', '2', '3', '4']);
  add(voice, 'Scale', 550, A.SCALES.map(s => s.name));
  add(voice, 'Tempo', 553, A.TEMPOS.map(n => n + ' BPM'));
  add(voice, 'Swing', 596, A.GROOVES);
  add(voice, 'Phrase form', 598, A.PHRASE_FORMS);
  for (const [bar, start] of [['a',556],['b',601]]) {
    for (let i = 0; i < 8; i++) {
      const bit = start + i * 5, tag = bar.toUpperCase() + (i + 1);
      const row = add($('bar-' + bar), tag, bit, A.SCALES[0].degrees);
      notes.push(rows.get(bit));
      add($('bar-' + bar), tag + ' length', bit + 3, ['Sixteenth', 'Eighth', 'Quarter', 'Rest']);
      row.classList.add('note-row');
    }
  }
  for (const [label, bit, options] of [['Backing',641,A.BACKING_TEXTURES],['Drum & bass',644,A.DRUM_BASS_GROOVES],
    ['Harmony',648,A.HARMONY_PROGS],['Lead',651,A.LEAD_EXPRESSIONS],['Stage',654,A.ACOUSTIC_STAGES]]) add(band, label, bit, options);
  const drop = add(band, 'Signature drop', 657, null, true);
  function sync(model, dna) {
    shown = dna;
    currentVoice = { ...model.voice, clip: null };
    const parsed = A.parseVoiceInfo(currentVoice);
    drop.firstChild.textContent = 'Signature drop · ' + A.SIGNATURE_DROPS[currentVoice.phraseForm & 3];
    for (const note of notes) {
      [...note.input.options].forEach((option, i) => {
        const label = A.noteName(parsed.rootMidi + A.scaleDegreeSemitones(currentVoice.scale, i));
        if (option.textContent !== label) option.textContent = label;
      });
    }
    for (const field of rows.values()) field.sync();
  }
  function reset(design, finish) {
    A.stop();
    values = { ...design?.values };
    setMaterials(design?.materials);
    $('coat-material').value = finish ? finish.material + 1 : 0;
    coatPicker.sync();
    $('coat-angle').value = finish?.angle ?? 0;
    $('coat-intensity').value = finish?.intensity ?? 45;
  }
  function copyFields(bytes, onlyMusic) {
    for (const [key, width] of Object.entries(E.widths)) {
      const start = Number(key);
      if (!onlyMusic || start >= 534) values[key] = ubu.read(bytes, start, width);
    }
    if (!onlyMusic) {
      // Keep all five finishes visible and independently editable after locking.
      const parts = ubu.PARTS.map((_, i) => ubu.read(bytes, 72 + i * 18, 5) === 31
        ? ubu.read(bytes, 77 + i * 18, 5) : 'matte');
      setMaterials({ parts, allow: [...textures.keys()], total: [0, 5], distinct: [0, 5], repeat: true });
    }
    preview();
  }
  $('lock-look').onclick = () => copyFields(shown, false);
  $('clear-look').onclick = () => { reset(null, coat()); preview(); };
  $('tone').onclick = () => A.playVoice(currentVoice);
  $('listen').onclick = () => A.playFanfare(currentVoice, null, i => {
    notes.forEach(({ row }, j) => row.classList.toggle('playing', i === j));
  }, { loop: $('song-loop').checked });
  $('stop-song').onclick = () => A.stop();
  run($('import-sound'), () => copyFields(ubu.fromCode($('sound-dna').value.trim()), true));
  $('pick-sound').onclick = () => $('sound-file').click();
  $('sound-file').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > ubuFile.MAX_BYTES) throw Error('Choose a .ubu file.');
      const result = await ubuFile.read(new Uint8Array(await file.arrayBuffer()), { allowUnsigned: true, resolveKey: ubuList.trustedKey });
      $('sound-dna').value = result.dna;
      copyFields(ubu.fromCode(result.dna), true);
    } catch (error) { notify(error.message); }
  };
  run($('copy-preview'), async () => {
    await navigator.clipboard.writeText(ubu.toCode(shown));
    notify('Copied the displayed DNA.');
  });
  reset();
  return { sync, reset, getDesign, coat };
}
