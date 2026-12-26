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
  let drafts, current;
  const mode = () => document.querySelector('input[name=mode]:checked').value;
  const value = id => $(id).value.trim();
  const limit = id => value(id) ? Number(value(id)) : null;
  let noticeTimer;
  const notify = message => {
    clearTimeout(noticeTimer);
    $('notice').textContent = message;
    if (message) noticeTimer=setTimeout(()=>{ $('notice').textContent=''; },6500);
  };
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
    drafts?.flush(); current=id;
    back.hidden = true;
    audio.stop(); window.scrollTo(0,0);
    if (id !== 'packs') studio.stop();
    for (const button of document.querySelectorAll('[data-page]')) {
      const active = id === button.dataset.page;
      button.setAttribute('aria-pressed', active);
      $(button.dataset.page).hidden = !active;
    }
    toolbar();
    if (id==='packs') packPreview();
    if (id === 'codes') history().catch(error => notify(error.message));
  }
  for (const button of document.querySelectorAll('[data-page]')) button.onclick = () => page(button.dataset.page);

  // On a single column the live preview may be several screens above the field being edited.
  const jump = $('jump-preview'), back = $('back-to-editor');
  let anchor, anchorTop;
  jump.onclick = () => {
    // Anchor to the first visible row so rotating the device keeps the same section in view.
    const top = jump.getBoundingClientRect().bottom;
    anchor = [...$('designer').querySelectorAll('summary, .line')].find(row => {
      const y = row.getBoundingClientRect().top;
      return y >= top && y < innerHeight;
    }) || $('designer');
    anchorTop = anchor.getBoundingClientRect().top;
    back.hidden = false;
    back.closest('.stage').scrollIntoView();
    back.focus({ preventScroll: true });
  };
  back.onclick = () => {
    back.hidden = true;
    window.scrollBy(0, anchor.getBoundingClientRect().top - Math.min(anchorTop, innerHeight / 2));
    jump.focus({ preventScroll: true });
  };

  let baseDNA, previewID, shownModel, hideImages = false;
  const designer = createDesigner({ preview: () => { preview(true); designChanged(); }, notify, run });
  const audio = createAudioEditor({ upload: file => api(null, file), notify, run, changed:()=>designChanged() });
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
  function fresh() { $('dna').value = ubu.toCode(ubu.randomDNA()); controls(); designChanged(); }
  $('fresh').onclick = fresh;
  $('sample').onclick = () => preview();
  $('keep').onclick = () => {
    if (!lastDNA) return;
    $('dna').value = lastDNA;
    designer.reset(null, designer.coat());
    document.querySelector('[value=fixed]').checked = true; designChanged();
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
    art = { front: data.front, back: data.back, ...data.expressions, wrapper:art.wrapper };
    for (const [key, ref] of Object.entries(art)) if (ref && key!=='wrapper') editor.restore(key, ref);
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
    editor.copy(from, to); designChanged();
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
    library,
    change(field,reference) { remember(reference); changeImage(field,reference); }
  });
  function character() {
    return { action: 'edition', name: value('name'), supply: limit('supply'), ...artwork(), rule: rule() };
  }
  const packKey=()=>studio.edit?'packs/'+studio.edit.id+'/'+studio.edit.version:'packs';
  const characterKey=()=>editing?'design/'+editing.id+'/'+editing.base:'design';
  const designChanged=()=>drafts?.changed(characterKey());
  const packChanged=()=>drafts?.changed(packKey());
  const studio = createPackStudio({api,notify,run,refresh,getImage:()=>art.wrapper,downloadPNG,getCount:()=>selected.length,
    changed:packChanged, samples, previewPack,
    enterEdit() { toolbar(); drafts.resume(packKey()); packPreview(); },
    leaveEdit(published) { if (published) drafts.published(packKey()); else drafts.guard(packKey()); },
    manage:{
      remaining:r=>available(r.spec.items,r.spec.cap,r.opened),
      codes(r) { if (value('release-select')!==r.id) { hideCodes(); offset=0; } $('release-select').value=r.id; select.sync(); page('codes'); },
      open:()=>page('packs')
    }
  });
  const sharing = createDistribution({run,notify,cardArtwork:studio.cardArtwork});
  const select = gameUi.select($('release-select'));
  const {action,show,close,pane,thumbnail,sortable,tile,compare}=studioUI;
  function toolbar() {
    $('tools').hidden = !['design','packs'].includes(current);
    $('pack-actions').hidden = current!=='packs';
    $('revision-actions').hidden=current!=='design' || !editing;
    $('publish-actions').hidden = current!=='design' || !!editing;
    drafts?.select(current==='packs'?packKey():current==='design'?characterKey():null);
  }
  function readDraft(type) {
    if (type.startsWith('packs/')) return {print:studio.design};
    if (type==='packs') return {name:value('release-name'),cap:value('pack-cap'),items:selected,
      repeat:$('repeat').checked,preview:$('public-pack').checked,social:value('pack-social'),print:studio.design,wrapper:art.wrapper};
    if (type!=='design') return artwork();
    return {name:value('name'),supply:value('supply'),...artwork(),rule:rule(),dna:value('dna')};
  }
  function loadDraft(type,data) {
    back.hidden = true;
    if (type.startsWith('packs')) {
      if (type==='packs') {
        $('release-name').value=data?.name || '';
        $('pack-cap').value=data?.cap ?? '';
        selected=(data?.items || []).filter(id=>find(id));
        $('repeat').checked=!!data?.repeat; $('public-pack').checked=!!data?.preview;
        $('pack-social').value=data?.social || 'generic'; studio.syncSocial();
        art.wrapper=data?.wrapper; editor.restore('wrapper',art.wrapper);
        if (held) held.art.wrapper=art.wrapper;
        pane('lineup'); pane('wrapper-panel');
      }
      studio.reset(data?.print); packPreview(); return;
    }
    const saved=data || {name:'',rule:{mode:'random'},front:null,back:null};
    loadArtwork(saved);
    if (type!=='design') { preview(true); return; }
    $('name').value=saved.name; $('supply').value=saved.supply ?? '';
    for (const option of document.querySelectorAll('[name=mode]')) option.checked=option.value===saved.rule.mode;
    $('cosmetic').checked=!!saved.rule.template;
    $('dna').value=saved.dna || saved.rule.template || ubu.toCode(ubu.randomDNA());
    for (const key of Object.keys(ranges)) delete ranges[key];
    Object.assign(ranges,saved.rule.ranges);
    controls();
  }
  for (const event of ['input','change']) {
    $('design').addEventListener(event,e=>{if(!e.target.closest('.stage')) designChanged();});
    $('pack-identity').addEventListener(event,packChanged);
  }
  function artworkKey() {return 'ububall:assets:'+owner;}
  function remember(ref) {
    if (!ref) return;
    try {
      const entries=JSON.parse(localStorage.getItem(artworkKey()) || '[]');
      localStorage.setItem(artworkKey(),JSON.stringify([...new Set([ref,...entries])].slice(0,500)));
    } catch { notify('Could not save this image in the device library.'); }
  }
  function library(key) {
    const images=new Map();
    function add(ref,name) {
      if (!ref) return;
      const hash=ref.split('.')[0];
      if (!images.has(hash) || ref.includes('.')) images.set(hash,{ref,name});
    }
    for (const r of catalog) {
      const a=r.artwork || r.spec;
      add(a.front,r.spec.name); add(a.back,r.spec.name+' · Back');
      for (const [k,ref] of Object.entries(a.expressions || {})) add(ref,r.spec.name+' · '+labels[k]);
    }
    for (const r of releases) for (const ref of r.images || []) add(ref,r.spec.name);
    for (const ref of JSON.parse(localStorage.getItem(artworkKey()) || '[]')) {
      if (!images.has(ref.split('.')[0])) add(ref,'Saved crop');
    }
    const grid=node('div',''); grid.className='swatches assets';
    for (const {ref,name} of images.values()) {
      const b=action(name,async()=>{
        const next=key==='wrapper'?ref.split('.')[0]:ref;
        if (!await E.artwork(next)) throw Error('Artwork unavailable.');
        close(); editor.restore(key,next); changeImage(key,next);
      });
      b.prepend(thumbnail(ref)); grid.append(b);
    }
    if (!images.size) grid.append(node('p','Choose an image to start your library.'));
    show('Artwork library',grid);
  }
  function changeImage(field,reference) {
    if (field==='wrapper') {
      art.wrapper=reference;
      if (held) held.art.wrapper=reference;
      packChanged();
      if (reference) notify('Image ready. Add it to the wrapper or replace the selected image.');
    } else {
      art[field]=reference;
      if (E.reactions.includes(field)) selectReaction(field); else preview(true);
      designChanged();
    }
  }
  function sampleModel(row) {
    const visual=row.artwork || row.spec;
    const code=E.roll(row.spec.rule,512);
    if (!code) throw Error('Unable to sample '+row.spec.name+'. Try again.');
    return E.decorate(ubu.decode(ubu.fromCode(code)),{...E.artworkFields(visual),name:row.spec.name,id:crypto.randomUUID()});
  }
  async function portrait(model) {
    const artwork={front:await E.artwork(model.edition.front,256)};
    return ubuRender({...model,artwork},'studio-sample');
  }
  async function samples(edit) {
    return Promise.all((edit?.spec.items || selected).map(async id=>{
      const model=sampleModel(find(id)), svg=await portrait(model);
      svg.setAttribute('width',240); svg.setAttribute('height',240);
      const face=await ubuPrint.image('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg)));
      const card=action(model.parts.fullName,()=>show(model.parts.fullName,audition(model))); card.prepend(svg);
      return {model,face,card};
    }));
  }
  function fanfare(model) {
    ubuAudio.stop();
    ubuAudio.playFanfare(model.voice);
  }
  function audition(model) {
    const content=node('div',''); content.className='audition';
    const face=ubuRender(model,'studio-reaction'), buttons=line();
    content.append(face,buttons);
    buttons.append(action('Front',()=>content.firstChild.replaceWith(face)),
      action('Back',()=>content.firstChild.replaceWith(ubuRender.back(model))),
      action('Play fanfare',()=>fanfare(model)),action('Stop',()=>ubuAudio.stop()));
    for (const [key,ref] of Object.entries(model.edition.expressions || {})) {
      buttons.append(action(labels[key],async()=>{
        const front=await E.artwork(ref,256);
        const pose=ubuRender({...model,artwork:{front}},'studio-pose');
        content.firstChild.replaceWith(pose);
      }));
    }
    return content;
  }
  $('studio-modal').addEventListener('close',()=>ubuAudio.stop());
  run($('hear-preview'),()=>{ if (shownModel) fanfare({...shownModel,voice:{...shownModel.voice,clip:audio.get()}}); });
  $('stop-preview').onclick=()=>ubuAudio.stop();
  async function previewPack(edit,name,image) {
    const preview=edit?edit.spec.preview:$('public-pack').checked;
    const social=edit?edit.spec.social:value('pack-social');
    const count=(edit?.spec.items || selected).length;
    const amount=count+(count===1?' collectible':' collectibles');
    const img=()=>Object.assign(new Image(),{src:image || '/assets/ububall-social.png',alt:name});
    const link=node('div',''), embed=node('div',''), print=node('div',''), grid=node('div','');
    grid.className='mockups';
    link.append(node('small','Before sign-in'),Object.assign(new Image(),{src:'/assets/ububall-logo.svg',alt:'Ububall',className:'preview-brand'}),node('h3',preview?name:'Redeem a pack'));
    if (preview && image) link.append(img());
    if (preview) link.append(node('p',amount));
    link.append(node('p','Sign in to claim it.'),Object.assign(node('strong','Sign in with Discord'),{className:'button primary'}));
    embed.append(node('small','Link preview'),node('h3',(social==='pack'?name:social==='mystery'?'Mystery pack':'Redeem a pack')+' · Ububall'),
      node('p',social==='pack'?'Open this Special Edition pack with '+amount+'.':social==='mystery'?'A surprise is waiting on ububall.':'Sign in to check your ububall pack.'),
      social==='pack'?img():Object.assign(new Image(),{src:'/assets/ububall-social.png'}));
    print.append(node('small','Printed card'),await sharing.preview(name,image));
    grid.append(link,embed,print);
    show('Preview distribution',grid,node('p','Sample only. The printed QR goes to the empty redemption form. Printed cards always show the pack.'));
  }
  // Keep one sample per catalog entry so rearranging the lineup never rerolls thumbnails.
  const thumbnails=new Map();
  function avatar(row) {
    const visual=row.artwork || row.spec;
    if (visual.front) return thumbnail(visual.front);
    const key=row.id+'/'+row.version;
    if (!thumbnails.has(key)) {
      try {
        const svg=ubuRender(sampleModel(row),'mini');
        thumbnails.set(key,'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg)));
      } catch { return thumbnail(null); }
    }
    const img=thumbnail(null); img.src=thumbnails.get(key); return img;
  }
  function filterLibrary() {
    const query=value('library-search').toLowerCase();
    for (const card of $('library').querySelectorAll('.tile')) card.hidden=!card.dataset.search.includes(query);
  }
  $('library-search').oninput=filterLibrary;
  $('pick-search').oninput=()=>{
    for (const pick of $('pick').children) pick.hidden=!pick.dataset.search.includes(value('pick-search').toLowerCase());
  };
  function duplicate(r) {
    if (editing) throw Error('Return to your character draft first.');
    const a=r.artwork || r.spec;
    drafts.fresh('design',{supply:r.spec.supply,...a,name:r.spec.name.slice(0,59)+' copy',
      rule:{...r.spec.rule,design:r.version>1?a.design:r.spec.rule.design}});
    page('design');
  }
  function toggleCharacter(row) {
    if (selected.includes(row.id)) selected=selected.filter(id=>id!==row.id);
    else {
      if (selected.length>=5) throw Error('A pack holds up to five characters.');
      if (row.spec.supply===row.minted) throw Error('This edition has sold out.');
      selected.push(row.id);
    }
    packChanged(); packPreview();
  }
  function addToPack(row) {
    if (studio.edit) throw Error('Return to your pack draft before adding a character.');
    if (!selected.includes(row.id)) toggleCharacter(row);
    page('packs'); pane('lineup');
  }
  function renderOrder() {
    const items=studio.edit?.spec.items || selected;
    function move(from,to) {
      if (studio.edit || !selected[from] || !selected[to]) return;
      selected.splice(to,0,selected.splice(from,1)[0]); packChanged(); packPreview();
    }
    $('order').replaceChildren(...items.map((key,i)=>{
      const r=find(key), row=node('li',''), info=node('div','');
      info.append(node('strong',r.spec.name),node('span',r.spec.rule.mode==='random'?'Random Stats':'Set Stats'));
      row.append(String(i+1),avatar(r),info);
      if (!studio.edit) {
        const up=action('Up',()=>move(i,i-1));
        up.disabled=i===0;
        row.append(up,action('Remove',()=>toggleCharacter(r)));
        sortable(row,i,move);
      }
      return row;
    }));
    for(const b of $('pick').children) {
      const r=find(b.dataset.id);
      b.setAttribute('aria-pressed',selected.includes(r.id));
      b.disabled=!selected.includes(r.id) && (r.spec.supply===r.minted || selected.length>=5);
    }
  }
  async function refresh(release = $('release-select').value) {
    const data = await api({ action: 'list' });
    thumbnails.clear();
    catalog = data.editions;
    releases = data.releases;
    studio.catalog(releases);
    $('recover-code').disabled = !data.recovery;
    if (!data.recovery) $('recover-code').checked = false;
    $('recovery-info').textContent = data.recovery ? 'Leave unchecked for one-time display.' : 'Encrypted recovery needs a server recovery key. Only hashes will be saved.';
    $('catalog').replaceChildren(...catalog.map(r => {
      const stats=r.spec.rule.mode==='random'?'Random Stats':'Set Stats';
      const card=tile(r.spec.name,'v'+r.version+' · '+stats+' · '+r.minted+' / '+size(r.spec.supply)+' minted',avatar(r),
        action('Edit design',()=>editArtwork(r)),action('Duplicate',()=>duplicate(r)),action('Add to pack',()=>addToPack(r)));
      card.dataset.search=(r.spec.name+' '+stats).toLowerCase();
      return card;
    }));
    filterLibrary();
    $('pick').replaceChildren(...catalog.map(r=>{
      const pick=action('',()=>toggleCharacter(r));
      pick.dataset.id=r.id;
      pick.dataset.search=r.spec.name.toLowerCase();
      pick.append(avatar(r),node('strong',r.spec.name),node('span',r.spec.supply?r.spec.supply-r.minted+' left':'Unlimited'));
      return pick;
    }));
    $('pick-search').oninput();
    $('release-select').replaceChildren(...releases.map(r => new Option(r.spec.name + ' · ' + r.id.slice(0, 6), r.id)));
    if (releases.some(r => r.id === release)) $('release-select').value = release;
    select.sync();
    packPreview();
  }
  function revisionMode(active) {
    for (const key of ['character-identity', 'generation', 'publish-actions', 'sample-info']) $(key).hidden = active;
    $('revision').hidden = !active;
    $('expressions').open = false;
    preview(true);
    for (const panel of $('design').children) panel.scrollTop=0;
  }
  async function editArtwork(row) {
    const data = await api({ action: 'artwork', id: row.id });
    if (editing) throw Error('Finish the current character revision first.');
    drafts.guard('design');
    page('design');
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
    revisionMode(true); toolbar(); drafts.resume(characterKey());
  }
  function exitRevision(published=false) {
    if (published) drafts.published(characterKey()); else drafts.guard(characterKey());
    editor.reset(held.slots);
    art = held.art;
    lastDNA = held.lastDNA;
    baseDNA = held.baseDNA;
    previewID = held.previewID;
    designer.reset(held.design, held.coat);
    audio.reset(held.clip);
    hideImages = false;
    editing = held = null;
    revisionMode(false); toolbar();
  }
  run($('revision-cancel'),()=>exitRevision());
  run($('revision-compare'),async()=>{
    const target=editing, version=Number(value('revision-list'));
    const old=await api({action:'artwork',id:target.id,version});
    if (target!==editing) return;
    const sample=fields=>E.decorate(ubu.decode(ubu.fromCode(baseDNA)),{...fields,name:target.spec.name,id:previewID});
    compare('Version '+version,'Working design',audition(sample(old)),audition(sample(artwork())));
  });
  run($('revision-load'), async () => {
    const version = Number($('revision-list').value), target = editing;
    if (!await gameUi.confirm({ title: 'Load version ' + version + '?', message: 'This replaces your unpublished design edits.', confirmLabel: 'Load' })) return;
    const data = await api({ action: 'artwork', id: target.id, version });
    if (editing !== target) return;
    loadArtwork(data);
    art.wrapper = held.art.wrapper;
    preview(true);
    designChanged();
    notify('Loaded v' + version + '. Publish to make this the latest version.');
  });
  run($('revision-save'), async () => {
    const target = editing;
    const fields = artwork();
    if (!lastDNA || document.querySelector('#designer input:invalid')) throw Error('Check the design settings.');
    if (!await gameUi.confirm({ title: 'Publish revision v' + (target.base + 1) + '?',
      message: 'Update ' + target.spec.name + ' for everyone following the latest version. Earlier versions remain available.', confirmLabel: 'Publish revision' })) return;
    $('studio').inert=true;
    let result;
    try { result=await api({ action:'revise',id:target.id,base:target.base,...fields }); }
    finally { $('studio').inert=false; }
    if (target === editing) exitRevision(true);
    await refresh();
    notify('Published ' + target.spec.name + ' version ' + result.version + '.');
  });
  run($('publish'), async () => {
    const spec = character();
    E.name(spec.name);
    if (!lastDNA || document.querySelector('#designer input:invalid, #stats input:invalid, #supply:invalid')) throw Error('Check the DNA and stat ranges.');
    const warnings = E.warnings(ubu.decode(ubu.fromCode(lastDNA)));
    const model = { ...shownModel, parts: { ...shownModel.parts, fullName: spec.name },
      edition: { ...shownModel.edition, name: spec.name, number: 1, supply: spec.supply } };
    const sample = node('div', '');
    sample.className = 'card-stage character-card';
    sample.inert = true;
    sample.append(ubuCard.tradingCard({ model, rarity: rarity.scoreRarity(model) }, { playSound: false }));
    if (!await gameUi.confirm({ title: 'Publish ' + spec.name + '?', confirmLabel: 'Publish', preview: sample,
      message: ['Sample card · ' + size(spec.supply) + ' copies · ' + (spec.rule.mode === 'random' ? 'Random Stats' : 'Set Stats'),
        ...warnings, 'The name, supply and DNA rules will be permanent. You can revise appearance and audio later.'].join('. ') })) return;
    $('studio').inert=true;
    let result;
    try {result=await api(spec);} finally { $('studio').inert=false; }
    drafts.published('design');
    await refresh();
    show('Published '+spec.name,node('p','Ready to use in a pack.'),
      action('Add to pack',()=>{addToPack(find(result.id));close();},true),
      action('Create another',()=>{drafts.fresh('design');close();}));
  });
  function find(key) { return catalog.find(r => r.id === key); }
  function available(items, cap, opened = 0) {
    const counts = items.map(find).filter(r => r.spec.supply).map(r => r.spec.supply - r.minted);
    if (cap) counts.push(cap - opened);
    return counts.length ? Math.min(...counts) + ' remaining' : 'Unlimited claims';
  }
  function packPreview() {
    studio.render();
    renderOrder();
    $('remaining').textContent = selected.length ? available(selected, limit('pack-cap')) : 'Choose one to five characters.';
  }
  $('release-name').oninput = $('pack-cap').oninput = packPreview;
  run($('release'), async () => {
    const spec = { action: 'pack', name: E.name(value('release-name')), items: selected, cap: limit('pack-cap'),
      repeat: $('repeat').checked, wrapper: null, preview: $('public-pack').checked, social: value('pack-social') };
    if (!selected.length) throw Error('Choose at least one character.');
    if (selected.some(id=>find(id).minted===find(id).spec.supply)) throw Error('Remove sold-out characters before publishing.');
    const lineup=selected.map((id,i)=>(i+1)+'. '+find(id).spec.name).join('   ');
    const review=[lineup,$('remaining').textContent,
      spec.repeat?'Multiple codes allowed per account':'One claim per account',
      spec.preview?'Artwork visible before sign-in':'Hidden before sign-in',
      'Link preview · '+$('pack-social').selectedOptions[0].textContent,
      'Lineup, visibility and claim rules are permanent. You can edit the wrapper, sound and opening later.'];
    if (!await gameUi.confirm({title:'Publish '+spec.name+'?',message:review.join('\n'),confirmLabel:'Publish pack'})) return;
    $('studio').inert = true;
    let result;
    try { result = await api({...spec,...await studio.fields(spec.name)}); }
    finally { $('studio').inert = false; }
    drafts.published('packs');
    drafts.fresh('packs');
    hideCodes(); offset=0;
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
  run($('preview-release'),async()=>{
    const pack=releases.find(r=>r.id===value('release-select'));
    if (pack) await previewPack(pack,pack.spec.name,await studio.cardArtwork(pack));
  });
  async function history() {
    const release = value('release-select'), pack = releases.find(r => r.id === release);
    $('download-wrapper').hidden = !pack?.poster && !pack?.spec.wrapper;
    $('preview-release').hidden = !pack;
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
    drafts=createDrafts({owner,read:readDraft,load:loadDraft,notify});
    drafts.start('design'); drafts.start('packs');
    page('design');
  }
  start().catch(error => notify(error.message));
})();
