'use strict';

function createPackStudio({ api, notify, run, refresh, getImage, downloadPNG, getCount, changed, enterEdit, leaveEdit, previewPack, samples, manage }) {
  const $ = id => document.getElementById(id), P = ubuPackDesign;
  const {pane,sortable,thumbnail,action,node,tile,show,close,materials,compare} = studioUI;
  const board = $('print-guides'), canvas = $('pack-preview'), ctx = board.getContext('2d');
  const scene = createPackScene(canvas), posterCanvas = document.createElement('canvas');
  const posterScene = createPackScene(posterCanvas, { preview: true });
  const clamp = (v,lo,hi) => Math.max(lo, Math.min(hi,v));
  const button = (text,fn) => {
    const b = Object.assign(document.createElement('button'), { textContent:text, className:'quiet' });
    run(b,fn); return b;
  };
  const upload = async blob => (await api(null,blob)).hash;
  const packLabel = { ...P.layer('title'), name:'Pack name', y:65, w:80, h:8, stroke:7 };
  function initial() {
    const d = P.defaults();
    d.layers.push({ ...P.layer('logo'), y:42, w:82, h:20 }, { ...packLabel });
    return d;
  }
  let design = initial(), index = 1, past = [], future = [], edit, held, renderId = 0, playing = false, drag;
  const layer = () => design.layers[index];
  const title = () => edit?.spec.name || $('release-name').value.trim() || 'New pack';
  // Keep the dynamic name in the editor, drafts and undo history. Only the finished
  // print needs one ordinary text layer per line. Older wrappers keep their artwork.
  const matches = (l, base) => l && Object.keys(base).every(k => l[k] === base[k]);
  const labelFont = document.fonts.load('800 24px "' + P.fonts[0] + '"');
  let labelBox;
  function labelLines(name) {
    const base = packLabel, [width,height] = ubuPrint.boxes.booster;
    const room = width * base.w / 100;
    for (let h = base.h; h >= 4; h -= .5) {
      ctx.font = '800 ' + height*h/100 + 'px "' + base.font + '",sans-serif';
      const fits = s => ctx.measureText(s).width <= room;
      if (h === base.h && ctx.measureText(name).width <= room * 1.2) return [base];
      const lines = [];
      let line = '';
      for (const word of name.split(/\s+/)) {
        if (line && !fits(line + ' ' + word)) { lines.push(line); line = ''; }
        if (line) line += ' ';
        if (fits(word)) { line += word; continue; }
        for (const ch of word) {
          if (line && !fits(line + ch)) { lines.push(line); line = ''; }
          line += ch;
        }
      }
      lines.push(line);
      if (lines.length * h <= 26) return lines.map((text,i) => ({
        ...base, kind:'text', name:'', text, h, y:68 + (i - (lines.length-1)/2)*h*1.1
      }));
    }
    return [base];
  }
  function forPrint() {
    if (edit || design.shape !== 'booster' || !matches(design.layers[1],packLabel)) return design;
    const lines = labelLines(title());
    if (lines.length === 1 || design.layers.length + lines.length - 1 > 32) return design;
    return {...design,layers:[design.layers[0], ...lines, ...design.layers.slice(2)]};
  }
  function loadDuplicate(d, name) {
    // Relink an untouched generated label to the new pack's name.
    if (d.shape === 'booster' && d.layers[1]?.kind === 'text') {
      const lines = labelLines(name);
      if (lines.every((line,i) => matches(d.layers[i+1],line))) d.layers.splice(1,lines.length,{...packLabel});
    }
    design=d; index=d.layers.length-1;
  }
  const warning = node('small','Text looks squeezed. Widen the layer or shorten the text.');
  warning.hidden = true;
  warning.setAttribute('role','status');
  $('board-info').before(warning);
  function squeezed(l) {
    if (!l.visible || !['text','title'].includes(l.kind)) return false;
    const [w,h] = ubuPrint.boxes[design.shape];
    ctx.font = '800 ' + h*l.h/100 + 'px "' + l.font + '",sans-serif';
    return ctx.measureText(l.kind === 'text' ? l.text : title()).width > w*l.w/100 * 1.4;
  }
  const amount = () => edit?.spec.items.length || getCount() || 3;
  const versions = gameUi.select($('past-print'));
  const social=gameUi.select($('pack-social'));
  $('pack-social').onchange = () => $('social-warning').hidden = $('pack-social').value !== 'pack';
  const viewport=$('viewport');
  let zoom=1, offsetX=0, offsetY=0, pan, space=false;
  function transform() {
    const limit = viewport.clientWidth*zoom*.44;
    offsetX=clamp(offsetX,-limit,limit); offsetY=clamp(offsetY,-limit,limit);
    $('print-board').style.transform='translate('+offsetX+'px,'+offsetY+'px) scale('+zoom+')';
    $('fit-view').textContent=Math.round(zoom*100)+'%';
  }
  function fit() { zoom=1; offsetX=offsetY=0; transform(); }
  function magnify(delta) {zoom=clamp(zoom+delta,.5,4); transform();}
  $('fit-view').onclick=fit;
  $('zoom-in').onclick=()=>magnify(.25);
  $('zoom-out').onclick=()=>magnify(-.25);
  viewport.onwheel=e=>{
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault(); magnify(Math.sign(-e.deltaY)*.25);
  };
  $('shortcuts').onclick=()=>show('Canvas shortcuts',node('p','Drag to move. Alt bypasses snapping. Drag the corner to resize or the top handle to rotate.'),
    node('p','Scroll to zoom. Space + drag or middle-drag to pan. Click the zoom percentage to reset.'),
    node('p','Arrows nudge by 1%. Shift moves by 5%. Delete removes a layer.'),
    node('p','Ctrl / Cmd + D duplicates. Ctrl / Cmd + Z undoes. Add Shift to redo.'));
  addEventListener('keydown',e=>{
    if ($('packs').hidden || document.querySelector('dialog[open],:popover-open') || e.target.closest('input,textarea,select,[contenteditable]') || drag || pan) return;
    const mod=e.ctrlKey || e.metaKey, k=e.key.toLowerCase();
    const l=layer(), delta={arrowright:[1,0],arrowleft:[-1,0],arrowup:[0,-1],arrowdown:[0,1]}[k];
    if (mod && k==='z') $(e.shiftKey?'redo-print':'undo-print').click();
    else if (mod && k==='y') $('redo-print').click();
    else if (mod && k==='d' && l) $('layer-copy').click();
    else if (k==='delete' && l) $('layer-delete').click();
    else if (k===' ' && !e.target.closest('button')) space=true;
    else if (delta && !mod && l && !l.locked) change(()=>{
      l.x=clamp(l.x+delta[0]*(e.shiftKey?5:1),-100,200);
      l.y=clamp(l.y+delta[1]*(e.shiftKey?5:1),-100,200);
    });
    else return;
    e.preventDefault();
  });
  addEventListener('keyup',e=>{if(e.key===' ') space=false;});
  addEventListener('blur',()=>{space=false;});
  function updateLayers() {
    const list=$('print-layers'); list.replaceChildren();
    for (let i=design.layers.length-1;i>=0;i--) {
      const l=design.layers[i], row=node('div','','layer');
      const name=l.name || l.text || names[l.kind];
      const pick=action(name,()=>{index=i; pane('inspector'); refreshFields();});
      pick.setAttribute('aria-pressed',i===index);
      pick.setAttribute('aria-label',name);
      pick.prepend(l.image || l.kind==='logo'?thumbnail(l.image):node('strong','T'));
      const eye=action('',()=>change(()=>{l.visible=!l.visible;}));
      eye.title=(l.visible?'Hide ':'Show ')+name;
      eye.setAttribute('aria-label',eye.title);
      eye.append(gameUi.icon(l.visible?'eye':'eye-off'));
      if (l.locked) pick.title='Locked';
      row.append(pick,eye); list.append(row);
      if (!l.locked) sortable(row,i,(from,to)=>{
        if (!design.layers[from] || design.layers[from].locked) return;
        change(()=>{design.layers.splice(to,0,design.layers.splice(from,1)[0]); index=to;});
      });
    }
  }
  function shapes(select) {
    const grid=node('div','','swatches wrappers');
    show('Choose a wrapper',grid);
    for (const [shape,name] of Object.entries(P.shapes)) {
      const b=action(name,()=>{close();select(shape);});
      b.setAttribute('aria-pressed',shape===design.shape);
      grid.append(b);
      previewTile(b,{...initial(),shape,base:design.base,accent:design.accent},'Sample');
    }
  }
  async function previewTile(b,d,name) {
    try {
      const canvas=await snapshot(d,name,3);
      const icon=node('canvas'); icon.width=icon.height=160;
      icon.getContext('2d').drawImage(canvas,0,0,160,160); b.prepend(icon);
    } catch { b.title='Preview unavailable'; }
  }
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
    refreshFields(); changed();
  }
  $('undo-print').onclick = () => undo(past,future);
  $('redo-print').onclick = () => undo(future,past);
  function reset(d) {
    design = d; index = d.layers.length-1; past = []; future = []; refreshFields();
  }
  function change(fn, rebuild = true) {
    record(); fn(); changed();
    if (rebuild) refreshFields(); else render();
  }
  function insert(l) {
    if (design.layers.length >= 32) throw Error('This wrapper already has 32 layers.');
    pane('layers'); pane('inspector');
    change(() => { design.layers.push(l); index = design.layers.length-1; });
  }
  const names = { title:'Pack name', text:'Text', logo:'Ububall logo', image:'Image' };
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
      if (kind === 'text') input.maxLength = key==='name'?64:128;
    }
    if (kind === 'checkbox') input.checked = obj[key]; else input.value = obj[key];
    input.disabled = obj === layer() && obj.locked && !['visible','locked'].includes(key);
    if (menu) gameUi.select(input);
    if (key==='shape' || key==='material') {
      const select = value => { input.value=value; input.dispatchEvent(new Event('change')); };
      const pick = action(key==='shape'?'Browse':'Swatches',()=>key==='shape'?shapes(select):materials(obj[key],select));
      row.append(pick);
    }
    let slider, active = false;
    if (kind==='number') {
      slider=Object.assign(node('input'),{type:'range',min:lo,max:hi,step:1,value:obj[key],disabled:input.disabled});
      slider.setAttribute('aria-label',name+' slider');
      row.insertBefore(slider,input);
      slider.oninput=()=>{input.value=slider.value; input.oninput();};
      slider.onchange=()=>input.onchange();
    }
    input.oninput = () => {
      if (menu || kind==='checkbox' || !input.checkValidity()) return;
      const v = kind==='number'?Number(input.value):input.value;
      if (v===obj[key]) return;
      try { P.normalize(obj===design?{...design,[key]:v}:{...design,layers:[{...obj,[key]:v}]}); }
      catch { return; }
      if (!active) { record(); active=true; }
      obj[key]=v; if (slider) slider.value=v;
      changed(); render();
    };
    input.onchange = () => {
      active=false;
      const v = kind === 'checkbox' ? input.checked : typeof obj[key] === 'number' ? Number(input.value) : input.value;
      const old = obj[key];
      if (old===v && input.checkValidity()) {
        if (key==='text' || key==='name') updateLayers();
        return;
      }
      if (!input.checkValidity()) { input.value = old; notify('Check the range for ' + name + '.'); return; }
      obj[key] = v;
      try { P.normalize(design); }
      catch { input.value = obj[key] = old; notify('Keep some of the image visible when cropping.'); return; }
      obj[key] = old;
      change(() => { obj[key] = v; }, ['visible','locked','text','sound','shape','material'].includes(key));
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
    base('angle','Gradient angle','number',0,360);
    base('materialAngle','Material angle','number',0,360);
    base('intensity','Material intensity (%)','number',0,100);
    for (const [key,label] of Object.entries({shine:'Foil shine',holo:'Holographic sheen',shadow:'Shadow',glow:'Glow',particles:'Particle intensity'}))
      effect(key,label + ' (%)','number',0,100);
    effect('fxColor','Glow & particles','color');
    effect('reveal','Reveal',{burst:'Burst',stars:'Stars',confetti:'Confetti',none:'None'});
    effect('speed','Opening speed (%)','number',50,200);
    effect('sound','Opening sound',{default:'Match wrapper',silent:'Silent',...P.shapes,...(design.audio ? {custom:'Uploaded clip'} : {})});
    $('clear-sound').hidden = !design.audio;
    updateLayers();
    const l = layer();
    $('layer-tools').hidden = !l;
    $('select-layer').hidden = !!l;
    $('replace-layer').hidden = !l?.image;
    for (const id of ['center-x','center-y','replace-layer']) $(id).disabled=!!l?.locked;
    if (l) {
      $('layer-up').disabled = l.locked || index === design.layers.length-1;
      $('layer-down').disabled = l.locked || index === 0;
      $('layer-delete').disabled = l.locked;
      $('layer-export').hidden = !l.image;
      const prop = (...args) => field('layer-fields',l,...args);
      prop('name','Layer name','text');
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
    playing = false; scene.reset(); $('samples').hidden = true;
    $('test-open').textContent = 'Test opening';
    $('board-info').textContent = 'Drag to move. Use the corner to resize or the top handle to rotate.';
  }
  async function render() {
    if (playing) stop();
    $('test-open').textContent='Test opening';
    $('samples').hidden=true;
    const id = ++renderId;
    $('pack-name').textContent = title();
    try {
      await labelFont;
      if (id !== renderId) return;
      const layout = forPrint();
      labelBox = layout === design ? null : { ...packLabel, y:68, h:(layout.layers.length - design.layers.length + 1)*layout.layers[1].h*1.1 };
      guides();
      const print = await ubuPrint.prepare(layout,title());
      if (id !== renderId) return;
      warning.hidden = !layout.layers.some(squeezed);
      scene.setPrint(print,amount());
    } catch (e) { if (id === renderId) notify(e.message); }
  }
  function tap() {
    scene.tap();
    if (!scene.awaitingTap()) $('test-open').textContent='Stop';
  }
  $('test-open').onclick = async () => {
    if (playing) { if (scene.awaitingTap()) tap(); else { stop(); render(); } return; }
    const id = ++renderId;
    $('test-open').textContent='Preparing…';
    try {
      const [print,models] = await Promise.all([ubuPrint.prepare(forPrint(),title()), samples(edit)]);
      if (id !== renderId) return;
      fit();
      scene.setPrint(print,amount()); playing = true; guides();
      const done = scene.play(amount(),models.map(m=>m.model),{silhouette:!models.length,sampleFaces:models.map(m=>m.face)});
      $('test-open').textContent = scene.awaitingTap() ? 'Tap to crack' : 'Stop';
      $('board-info').textContent = 'Preview only. This does not mint or claim anything.';
      await done;
      if (id === renderId) {
        stop(); render();
        if (models.length) {
          $('samples').replaceChildren(...models.map(({card})=>card));
          $('samples').hidden=false;
          $('board-info').textContent='Sample rolls in reveal order. Select a character to preview faces and sound.';
        }
      }
    } catch (e) { stop(); notify(e.message); }
  };

  function bounds(l) {
    const [w,h,x=0,y=0] = ubuPrint.boxes[design.shape], ratio = 1000/(design.shape === 'starter' ? 600 : 400);
    if (l === design.layers[1] && labelBox) l = labelBox;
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
    if (playing) { tap(); return; }
    if (e.button===0) board.focus({preventScroll:true});
    if (drag || pan) return;
    if (e.button===1 || space) {
      e.preventDefault(); pan={id:e.pointerId,x:e.clientX-offsetX,y:e.clientY-offsetY};
      board.setPointerCapture(e.pointerId); return;
    }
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
    if (pan?.id===e.pointerId) {
      offsetX=e.clientX-pan.x; offsetY=e.clientY-pan.y; transform(); return;
    }
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.moved) { record(); drag.moved = true; }
    const [x,y] = point(e), { b, before } = drag, [u,v] = local(b,x,y), l = layer();
    if (drag.rotate) l.rotation = Math.round(Math.atan2(y-b.y,x-b.x)*180/Math.PI+90);
    else if (drag.resize) {
      l.w = clamp(Math.round(2*u/b.dx),1,400); l.h = clamp(Math.round(2*v/b.dy),1,400);
    } else {
      const snap = n => $('snap').checked && !e.altKey && Math.abs(n-50)<1.5 ? 50 : clamp(Math.round(n*10)/10,-100,200);
      l.x = snap(before.x+(x-drag.x)/b.dx); l.y = snap(before.y+(y-drag.y)/b.dy);
    }
    render();
  };
  board.onlostpointercapture = () => {
    if (pan) { pan=null; return; }
    if (!drag) return;
    if (drag.moved) changed();
    drag=null; pane('layers'); pane('inspector'); refreshFields();
  };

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
  run($('replace-layer'),()=>{
    if (!getImage()) throw Error('Choose artwork first.');
    change(()=>{ layer().image=getImage(); });
  });
  for (const axis of ['x','y']) $('center-'+axis).onclick=()=>change(()=>{ layer()[axis]=50; });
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
    $('studio').inert = true;
    try {
      const ac = new OfflineAudioContext(2,1,ubuEditions.sampleRate);
      const audio = await ac.decodeAudioData(await file.arrayBuffer());
      const hash = await upload(packWav(audio));
      change(() => { design.audio = hash; design.sound = 'custom'; });
      notify('Opening sound ready.');
    } catch (err) { notify(err.message); }
    finally { $('studio').inert = false; }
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
      const first=row.firstElementChild;
      try { previewTile(first,P.normalize(JSON.parse(localStorage.getItem(key))),key.slice(prefix.length)); }
      catch { first.title='Invalid template'; }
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
    $('pack-identity').hidden = $('release').hidden = $('choices').hidden = !!edit;
    $('exit-print').hidden = $('print-history').hidden = $('save-revision').hidden = !edit;
    $('remaining').hidden = !!edit;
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
      const row = tile(r.spec.name,'v'+r.version+' · '+r.opened+' opened · '+manage.remaining(r),
        thumbnail(r.poster || r.spec.wrapper),action('Codes & claims',()=>manage.codes(r)));
      row.dataset.search=r.spec.name.toLowerCase();
      for (const duplicate of [false,true]) row.lastChild.append(button(duplicate?'Duplicate design':'Edit design',async () => {
        const data = await api({action:'print',release:r.id});
        if (edit) throw Error('Finish the current pack revision first.');
        manage.open();
        const d = P.normalize(data.print || legacy(r));
        if (duplicate) change(()=>loadDuplicate(d,r.spec.name));
        else {
          held = {design,index,past,future};
          setMode({...r,version:data.current}); reset(d); enterEdit(edit);
        }
        pane('lineup'); pane('wrapper-panel');
      }));
      return row;
    }));
  }
  function exit(published=false) {
    leaveEdit(published);
    setMode(null); ({design,index,past,future} = held); held = null; refreshFields(); manage.open();
  }
  run($('exit-print'),()=>exit());
  run($('compare-print'),async()=>{
    const version=Number($('past-print').value), target=edit;
    const data=await api({action:'print',release:target.id,version});
    if (target!==edit) return;
    const old=data.print ? (await snapshot(data.print,title(),amount())).toDataURL() : await ubuEditions.artwork(data.poster);
    const img=src=>Object.assign(new Image(),{src});
    compare('Version '+version,'Working design',old?img(old):node('p','Original wrapper'),img((await snapshot(design,title(),amount())).toDataURL()));
  });
  run($('previews'),async()=>{
    const image=(await snapshot(forPrint(),title(),amount())).toDataURL();
    await previewPack(edit,title(),image);
  });
  run($('load-print'),async () => {
    const target = edit;
    const data = await api({action:'print',release:target.id,version:Number($('past-print').value)});
    if (edit === target) change(()=>{ design = P.normalize(data.print || legacy(target)); index=design.layers.length-1; });
  });
  run($('restore-print'), async () => {
    const target = edit, version = Number($('past-print').value);
    if (!await gameUi.confirm({title:'Restore version '+version+'?',
      message:'Republish the saved design and discard current draft edits. Earlier versions stay available.', confirmLabel:'Restore'})) return;
    $('studio').inert = true;
    try {
      const result = await api({action:'restore-print',release:target.id,base:target.version,version});
      exit(true); await refresh(); notify('Restored version '+version+' as v'+result.version+'.');
    } finally { $('studio').inert = false; }
  });
  async function snapshot(print,name,count) {
    posterScene.setPrint(await ubuPrint.prepare(print,name),count);
    posterScene.snapshot();
    const image=posterCanvas.cloneNode();
    image.getContext('2d').drawImage(posterCanvas,0,0);
    return image;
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
    const print = P.normalize(forPrint());
    if (print.sound === 'custom' && !print.audio) throw Error('Choose an opening sound first.');
    const canvas = await snapshot(print,name,amount());
    const blob = await new Promise(resolve=>canvas.toBlob(resolve));
    if (!blob) throw Error('Unable to save pack preview.');
    return {print,poster:await upload(blob)};
  }
  run($('save-revision'),async () => {
    const target = edit;
    if (!await gameUi.confirm({title:'Publish design?',message:'Update '+title()+' for future openings.',confirmLabel:'Publish'})) return;
    $('studio').inert = true;
    try {
      const result = await api({action:'revise-print',release:target.id,base:target.version,...await fields(target.spec.name)});
      exit(true); await refresh(); notify('Published wrapper v'+result.version+'.');
    } finally { $('studio').inert = false; }
  });
  refreshFields(); templateList();
  return {render,fields,catalog,stop,cardArtwork, snapshot, initial,
    get design(){return design;}, get edit(){return edit;},
    reset(d) {reset(P.normalize(d || initial())); fit();},
    syncSocial() {social.sync(); $('pack-social').onchange();}
  };
}
