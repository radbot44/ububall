'use strict';

function createPackStudio({ api, notify, run, refresh, getImage, downloadPNG, getCount }) {
  const $ = id => document.getElementById(id), P = ubuPackDesign;
  const board = $('print-guides'), canvas = $('pack-preview'), ctx = board.getContext('2d');
  const scene = createPackScene(canvas), posterCanvas = document.createElement('canvas');
  const posterScene = createPackScene(posterCanvas, { preview: true });
  const clamp = (v,lo,hi) => Math.max(lo, Math.min(hi,v));
  const button = (text,fn) => {
    const b = Object.assign(document.createElement('button'), { textContent:text, className:'quiet' });
    run(b,fn); return b;
  };
  const upload = async blob => (await api(null,blob)).hash;
  function initial() {
    const d = P.defaults();
    d.layers.push({ ...P.layer('logo'), y:42, w:82, h:20 }, { ...P.layer('title'), y:65, w:80, h:8, stroke:7 });
    return d;
  }
  let design = initial(), index = 1, past = [], future = [], edit, held, renderId = 0, playing = false, drag;
  const layer = () => design.layers[index];
  const title = () => edit?.spec.name || $('release-name').value.trim() || 'New pack';
  const amount = () => edit?.spec.items.length || getCount() || 3;
  const versions = gameUi.select($('past-print'));
  gameUi.select($('pack-social'));
  $('pack-social').onchange = () => $('social-warning').hidden = $('pack-social').value !== 'pack';
  function historyState() {
    $('undo-print').disabled = !past.length;
    $('redo-print').disabled = !future.length;
  }
  function record() {
    past.push(structuredClone({design,index}));
    if (past.length > 80) past.shift();
    future = []; historyState();
  }
  function undo(from,to) {
    if (!from.length) return;
    to.push({design,index});
    ({design,index} = from.pop());
    refreshFields();
  }
  $('undo-print').onclick = () => undo(past,future);
  $('redo-print').onclick = () => undo(future,past);
  function reset(d) {
    design = d; index = d.layers.length-1; past = []; future = []; refreshFields();
  }
  function change(fn, rebuild = true) {
    record(); fn();
    if (rebuild) refreshFields(); else render();
  }
  function insert(l) {
    if (design.layers.length >= 32) throw Error('This wrapper already has 32 layers.');
    change(() => { design.layers.push(l); index = design.layers.length-1; });
  }
  const names = { title:'Pack name', text:'Text', logo:'UbuBall logo', image:'Image' };
  function field(host,obj,key,name,kind,lo,hi) {
    const row = document.createElement('div'), label = document.createElement('span');
    label.textContent = name; row.className = 'line';
    const menu = typeof kind === 'object', input = document.createElement(menu ? 'select' : 'input');
    input.setAttribute('aria-label',name);
    row.append(label,input); $(host).append(row);
    if (menu) {
      for (const [value,text] of Object.entries(kind)) input.add(new Option(text,value));
    } else {
      input.type = kind;
      if (kind === 'number') Object.assign(input,{min:lo,max:hi,step:'any',required:true});
      if (kind === 'text') input.maxLength = 128;
    }
    if (kind === 'checkbox') input.checked = obj[key]; else input.value = obj[key];
    input.disabled = obj === layer() && obj.locked && !['visible','locked'].includes(key);
    if (menu) gameUi.select(input);
    input.onchange = () => {
      const v = kind === 'checkbox' ? input.checked : typeof obj[key] === 'number' ? Number(input.value) : input.value;
      const old = obj[key];
      if (!input.checkValidity()) { input.value = old; notify('Check the range for ' + name + '.'); return; }
      obj[key] = v;
      try { P.normalize(design); }
      catch { input.value = obj[key] = old; notify('Keep some of the image visible when cropping.'); return; }
      obj[key] = old;
      change(() => { obj[key] = v; }, ['visible','locked','text','sound','shape'].includes(key));
    };
  }
  const menu = arr => Object.fromEntries(arr.map(v => [v,v]));
  function refreshFields() {
    historyState();
    for (const host of ['surface-fields','effect-fields','layer-fields','print-layers']) $(host).replaceChildren();
    const base = (...args) => field('surface-fields',design,...args);
    const effect = (...args) => field('effect-fields',design,...args);
    base('shape','Wrapper',P.shapes);
    base('mode','Print style',{overlay:'Overlay',replace:'Full replacement'});
    base('base','Base color','color'); base('gradient','Gradient','checkbox'); base('accent','Accent color','color');
    base('material','Material',{'-1':'None', ...ubu.TEXTURES});
    base('angle','Material & gradient angle','number',0,360);
    base('intensity','Material intensity (%)','number',0,100);
    for (const [key,label] of Object.entries({shine:'Foil shine',holo:'Holographic sheen',shadow:'Shadow',glow:'Glow',particles:'Particle intensity'}))
      effect(key,label + ' (%)','number',0,100);
    effect('fxColor','Glow & particles','color');
    effect('reveal','Reveal',{burst:'Burst',stars:'Stars',confetti:'Confetti',none:'None'});
    effect('speed','Opening speed (%)','number',50,200);
    effect('sound','Opening sound',{default:'Match wrapper',silent:'Silent',...P.shapes,...(design.audio ? {custom:'Uploaded clip'} : {})});
    $('clear-sound').hidden = !design.audio;
    for (let i=design.layers.length-1; i>=0; i--) {
      const l = design.layers[i];
      const b = button((l.visible?'':'Hidden · ') + (l.locked?'Locked · ':'') + (i+1) + ' · ' + (l.text || names[l.kind]), () => {
        index = i; refreshFields();
      });
      b.setAttribute('aria-pressed', i === index); $('print-layers').append(b);
    }
    const l = layer();
    $('layer-tools').hidden = !l;
    if (l) {
      $('layer-up').disabled = l.locked || index === design.layers.length-1;
      $('layer-down').disabled = l.locked || index === 0;
      $('layer-delete').disabled = l.locked;
      $('layer-export').hidden = !l.image;
      const prop = (...args) => field('layer-fields',l,...args);
      prop('locked','Lock layer','checkbox'); prop('visible','Visible','checkbox');
      if (l.kind === 'text') prop('text','Text','text');
      if (['title','text'].includes(l.kind)) {
        prop('font','Font',menu(P.fonts)); prop('color','Text color','color');
        prop('outline','Outline color','color'); prop('stroke','Outline (%)','number',0,20);
      }
      prop('opacity','Opacity (%)','number',0,100);
      prop('blend','Blending',{...menu(P.blends),'source-over':'Normal'});
      prop('x','Center X (%)','number',-100,200); prop('y','Center Y (%)','number',-100,200);
      prop('w','Width (%)','number',1,400); prop('h','Height (%)','number',1,400);
      prop('rotation','Rotation (°)','number',-360,360);
      if (l.image) for (const edge of ['left','top','right','bottom']) prop(edge,'Crop '+edge+' (%)','number',0,99);
    }
    render();
  }
  function stop() {
    renderId++;
    playing = false; scene.reset();
    $('test-open').textContent = 'Test opening';
    $('board-info').textContent = 'Drag layers to move. Use the corner to resize or the top handle to rotate.';
  }
  async function render() {
    if (playing) stop();
    const id = ++renderId;
    $('pack-name').textContent = title();
    guides();
    try {
      const print = await ubuPrint.prepare(design,title());
      if (id === renderId) scene.setPrint(print,amount());
    } catch (e) { if (id === renderId) notify(e.message); }
  }
  $('test-open').onclick = async () => {
    if (playing) { if (scene.awaitingTap()) scene.tap(); else { stop(); render(); } return; }
    const id = ++renderId;
    try {
      const print = await ubuPrint.prepare(design,title());
      if (id !== renderId) return;
      scene.setPrint(print,amount()); playing = true; guides();
      const done = scene.play(amount(),[],{silhouette:true});
      $('test-open').textContent = scene.awaitingTap() ? 'Tap to crack' : 'Stop';
      $('board-info').textContent = 'Preview only. This does not mint or claim anything.';
      await done;
      if (id === renderId) { stop(); render(); }
    } catch (e) { stop(); notify(e.message); }
  };

  function bounds(l) {
    const [w,h,x=0,y=0] = ubuPrint.boxes[design.shape], ratio = 1000/(design.shape === 'starter' ? 600 : 400);
    return { x:500+(x+w*(l.x/100-.5))*ratio, y:500+(y+h*(l.y/100-.5))*ratio,
      w:l.w*w*ratio/100, h:l.h*h*ratio/100, rad:l.rotation*Math.PI/180, dx:w*ratio/100, dy:h*ratio/100 };
  }
  board.width = board.height = 1000;
  function guides() {
    ctx.clearRect(0,0,1000,1000);
    const l = layer();
    if (!l?.visible || l.locked || playing) return;
    const b = bounds(l);
    ctx.save(); ctx.strokeStyle = '#65ede0'; ctx.lineWidth = 3;
    if (drag) {
      const center = bounds({...l,x:50,y:50});
      ctx.beginPath(); ctx.moveTo(center.x,0); ctx.lineTo(center.x,1000); ctx.moveTo(0,center.y); ctx.lineTo(1000,center.y);
      ctx.globalAlpha = .7; ctx.stroke(); ctx.globalAlpha = 1;
    }
    ctx.translate(b.x,b.y); ctx.rotate(b.rad); ctx.strokeRect(-b.w/2,-b.h/2,b.w,b.h);
    ctx.beginPath(); ctx.moveTo(0,-b.h/2); ctx.lineTo(0,-b.h/2-48); ctx.stroke();
    for (const [x,y] of [[0,-b.h/2-48],[b.w/2,b.h/2]]) {
      ctx.beginPath(); ctx.arc(x,y,14,0,Math.PI*2); ctx.fillStyle = '#12394b'; ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }
  function point(e) {
    const r = board.getBoundingClientRect();
    return [(e.clientX-r.left)*1000/r.width,(e.clientY-r.top)*1000/r.height];
  }
  const local = (b,x,y) => [(x-b.x)*Math.cos(b.rad)+(y-b.y)*Math.sin(b.rad),
    (y-b.y)*Math.cos(b.rad)-(x-b.x)*Math.sin(b.rad)];
  board.onpointerdown = e => {
    if (playing) { scene.tap(); return; }
    if (drag) return;
    const [x,y] = point(e);
    const order = [index,...design.layers.map((_,i)=>i).reverse()];
    for (const i of order) {
      const l = design.layers[i];
      if (!l?.visible || l.locked) continue;
      const b = bounds(l), [u,v] = local(b,x,y);
      const rotate = i===index && Math.hypot(u,v+b.h/2+48)<30;
      const resize = i===index && Math.hypot(u-b.w/2,v-b.h/2)<30;
      if (!rotate && !resize && (Math.abs(u)>b.w/2 || Math.abs(v)>b.h/2)) continue;
      index = i; drag = {x,y,b,rotate,resize,before:{...l},id:e.pointerId};
      board.setPointerCapture(e.pointerId); guides(); break;
    }
  };
  board.onpointermove = e => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.moved) { record(); drag.moved = true; }
    const [x,y] = point(e), { b, before } = drag, [u,v] = local(b,x,y), l = layer();
    if (drag.rotate) l.rotation = Math.round(Math.atan2(y-b.y,x-b.x)*180/Math.PI+90);
    else if (drag.resize) {
      l.w = clamp(Math.round(2*u/b.dx),1,400); l.h = clamp(Math.round(2*v/b.dy),1,400);
    } else {
      const snap = n => Math.abs(n-50)<1.5 ? 50 : clamp(Math.round(n*10)/10,-100,200);
      l.x = snap(before.x+(x-drag.x)/b.dx); l.y = snap(before.y+(y-drag.y)/b.dy);
    }
    render();
  };
  board.onlostpointercapture = () => { drag = null; refreshFields(); };

  for (const kind of ['text','title','logo']) run($('insert-'+kind), () => {
    insert({...P.layer(kind), text:kind === 'text' ? 'New text' : '', h:kind === 'logo'?20:9});
  });
  for (const kind of ['art','bg']) run($('insert-'+kind), () => {
    const image = getImage();
    if (!image) throw Error('Choose and upload an image first.');
    const [w,h] = ubuPrint.boxes[design.shape], size = Math.min(w,h)*65;
    const l = {...P.layer('image'),image,w:size/w,h:size/h};
    if (kind === 'art') insert(l);
    else {
      if (design.layers.length >= 32) throw Error('This wrapper already has 32 layers.');
      change(() => { design.layers.unshift({...l,w:100,h:100}); index = 0; });
    }
  });
  $('layer-delete').onclick = () => change(() => { design.layers.splice(index,1); index = Math.min(index,design.layers.length-1); });
  run($('layer-copy'), () => insert({...layer(), locked:false}));
  run($('layer-export'), () => downloadPNG(layer().image,title(),'layer-'+(index+1)));
  for (const [key,delta] of [['up',1],['down',-1]]) $('layer-'+key).onclick = () => change(() => {
    const row = design.layers.splice(index,1)[0]; index += delta; design.layers.splice(index,0,row);
  });
  $('choose-sound').onclick = () => $('open-sound').click();
  $('clear-sound').onclick = () => change(() => { design.audio = null; design.sound = 'default'; });
  $('open-sound').onchange = async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    $('packs').inert = true;
    try {
      const ac = new OfflineAudioContext(2,1,ubuEditions.sampleRate);
      const audio = await ac.decodeAudioData(await file.arrayBuffer());
      const hash = await upload(packWav(audio));
      change(() => { design.audio = hash; design.sound = 'custom'; });
      notify('Opening sound ready.');
    } catch (err) { notify(err.message); }
    finally { $('packs').inert = false; }
  };
  function templateList() {
    $('print-templates').replaceChildren();
    const prefix = 'ububall:wrapper:';
    for (const key of Object.keys(localStorage).filter(k => k.startsWith(prefix))) {
      const row = document.createElement('div'); row.className = 'row';
      row.append(button('Load '+key.slice(prefix.length), () => {
        const next = P.normalize(JSON.parse(localStorage.getItem(key)));
        change(() => { design = next; index = design.layers.length-1; });
      }),button('Delete', async () => {
        if (!await gameUi.confirm({ title:'Delete template?', message:key.slice(prefix.length), confirmLabel:'Delete' })) return;
        localStorage.removeItem(key); templateList();
      }));
      $('print-templates').append(row);
    }
  }
  run($('save-print'), async () => {
    const name = ubuEditions.name($('template-title').value.trim()), key = 'ububall:wrapper:'+name;
    if (localStorage.getItem(key) && !await gameUi.confirm({ title:'Replace template?', message:name, confirmLabel:'Replace' })) return;
    localStorage.setItem(key,JSON.stringify(P.normalize(design))); templateList(); notify('Template saved.');
  });
  function assets(d) {
    return new Set([...d.layers.map(l => l.image).filter(Boolean), ...(d.audio ? ['audio/'+d.audio] : [])]);
  }
  run($('export-print'), async () => {
    const data = P.normalize(design), files = {};
    for (const key of assets(data)) {
      const response = await fetch('/api/'+(key.includes('/') ? key : 'art/'+key));
      if (!response.ok) throw Error('Missing template asset.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = '';
      for (let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
      files[key] = btoa(binary);
    }
    const link = document.createElement('a'); link.download = 'ububall-wrapper.json';
    link.href = URL.createObjectURL(new Blob([JSON.stringify({format:1,design:data,files})],{type:'application/json'}));
    link.click(); setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  });
  $('import-print').onclick = () => $('print-file').click();
  $('print-file').onchange = async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try {
      const data = JSON.parse(await file.text()), next = P.normalize(data.design);
      if (data.format !== 1) throw Error('Invalid template.');
      const items = assets(next);
      if (items.size && !await gameUi.confirm({ title:'Import template?', message:'This uploads '+items.size+' public assets.', confirmLabel:'Import' })) return;
      for (const k of items) {
        const bytes = Uint8Array.from(atob(data.files[k]),ch=>ch.charCodeAt(0));
        const hash = k.split('/').at(-1);
        if (await ubuEditions.hash(bytes) !== hash) throw Error('Invalid template asset.');
        await upload(new Blob([bytes],{type:k.includes('/')?'audio/wav':'image/png'}));
      }
      change(()=>{ design = next; index = design.layers.length-1; });
    } catch (err) { notify(err.message); }
  };
  function setMode(release) {
    edit = release;
    $('pack-identity').hidden = $('release').hidden = $('pack-list').parentElement.hidden = !!edit;
    $('print-history').hidden = $('save-revision').hidden = !edit;
    $('order').hidden = $('remaining').hidden = !!edit;
    if (edit) {
      $('print-name').textContent = edit.spec.name + ' · v' + edit.version;
      $('past-print').replaceChildren(...Array.from({length:edit.version},(_,i) => new Option('Version '+(edit.version-i),edit.version-i)));
      versions.sync();
      $('past-print').onchange = () => { $('restore-print').disabled = Number($('past-print').value) >= edit.version; };
      $('past-print').onchange();
    }
  }
  function legacy(r) {
    const d = initial();
    if (r.spec.wrapper) d.layers[0] = {...P.layer('image'),image:r.spec.wrapper.split('.')[0],w:70,h:47,y:40};
    return d;
  }
  function catalog(releases) {
    $('pack-list').replaceChildren(...releases.map(r => {
      const row = document.createElement('div'); row.className = 'row';
      row.append(r.spec.name+' · v'+r.version);
      for (const duplicate of [false,true]) row.append(button(duplicate?'Duplicate design':'Edit design',async () => {
        const data = await api({action:'print',release:r.id});
        if (edit) return;
        const d = data.print || legacy(r);
        if (duplicate) change(()=>{ design=d; index=d.layers.length-1; });
        else {
          held = {design,index,past,future};
          setMode({...r,version:data.current}); reset(d);
        }
        $('packs').scrollIntoView({block:'start'});
      }));
      return row;
    }));
  }
  function exit() {
    setMode(null); ({design,index,past,future} = held); held = null; refreshFields();
  }
  $('exit-print').onclick = exit;
  run($('load-print'),async () => {
    const target = edit;
    const data = await api({action:'print',release:target.id,version:Number($('past-print').value)});
    if (edit === target) change(()=>{ design = data.print || legacy(target); index=design.layers.length-1; });
  });
  run($('restore-print'), async () => {
    const target = edit, version = Number($('past-print').value);
    if (!await gameUi.confirm({title:'Restore version '+version+'?',
      message:'Republish the saved design and discard current draft edits. Earlier versions stay available.', confirmLabel:'Restore'})) return;
    $('packs').inert = true;
    try {
      const result = await api({action:'restore-print',release:target.id,base:target.version,version});
      exit(); await refresh(); notify('Restored version '+version+' as v'+result.version+'.');
    } finally { $('packs').inert = false; }
  });
  async function snapshot(print,name,count) {
    posterScene.setPrint(await ubuPrint.prepare(print,name),count);
    posterScene.snapshot();
    return posterCanvas;
  }
  // Re-render the published version for cards, including older material designs.
  async function cardArtwork(pack) {
    if (!pack.poster) return ubuEditions.artwork(pack.spec.wrapper);
    const { print } = await api({action:'print',release:pack.id,version:pack.version});
    if (!print) return ubuEditions.artwork(pack.poster);
    const canvas = await snapshot(print,pack.spec.name,pack.spec.items.length);
    return canvas.toDataURL();
  }
  async function fields(name) {
    if ($('packs').querySelector('#surface-fields input:invalid, #effect-fields input:invalid, #layer-fields input:invalid, #pack-identity:not([hidden]) input:invalid')) throw Error('Check pack settings before publishing.');
    const print = P.normalize(design);
    if (print.sound === 'custom' && !print.audio) throw Error('Choose an opening sound first.');
    const canvas = await snapshot(print,name,amount());
    const blob = await new Promise(resolve=>canvas.toBlob(resolve));
    if (!blob) throw Error('Unable to save pack preview.');
    return {print,poster:await upload(blob)};
  }
  run($('save-revision'),async () => {
    const target = edit;
    if (!await gameUi.confirm({title:'Publish design?',message:'Update '+title()+' for future openings.',confirmLabel:'Publish'})) return;
    $('packs').inert = true;
    try {
      const result = await api({action:'revise-print',release:target.id,base:target.version,...await fields(target.spec.name)});
      exit(); await refresh(); notify('Published wrapper v'+result.version+'.');
    } finally { $('packs').inert = false; }
  });
  refreshFields(); templateList();
  return {render,fields,catalog,stop,cardArtwork};
}
