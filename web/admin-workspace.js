'use strict';

// Shared controls for the Special Editions editors.
const studioUI = (() => {
  const $ = id => document.getElementById(id);
  const node = (tag,text = '',className = '') => Object.assign(document.createElement(tag),{textContent:text,className});
  const dialog = $('studio-modal');
  function show(title,...children) {
    $('modal-name').textContent = title;
    $('modal-body').replaceChildren(...children);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  const close = () => dialog.close();
  $('close-studio').onclick = close;
  function action(text,fn,primary=false) {
    const b = node('button',text,primary?'primary':'quiet');
    b.onclick = async () => {
      b.disabled = true;
      try { await fn(); }
      catch (err) {
        if (dialog.open) $('modal-body').prepend(node('p',err.message,'error'));
        else $('notice').textContent = err.message;
      } finally { b.disabled = false; }
    };
    return b;
  }
  function pane(id) {
    const group = $(id).parentElement;
    for (const button of group.querySelectorAll('[data-pane]')) {
      const selected = button.dataset.pane === id;
      button.setAttribute('aria-pressed',selected);
      $(button.dataset.pane).hidden = !selected;
    }
    group.scrollTop = 0;
  }
  for (const tabs of document.querySelectorAll('.tabs')) {
    for (const b of tabs.children) b.onclick = () => pane(b.dataset.pane);
    pane(tabs.firstElementChild.dataset.pane);
  }
  function sortable(row,from,reorder) {
    row.draggable = true;
    row.ondragstart = e => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-ubu-'+row.parentElement.id,String(from));
    };
    row.ondragover = e => {
      if (e.dataTransfer.types.includes('application/x-ubu-'+row.parentElement.id)) {
        e.preventDefault(); row.classList.add('drop');
      }
    };
    row.ondragleave = () => row.classList.remove('drop');
    row.ondrop = e => {
      e.preventDefault(); row.classList.remove('drop');
      const raw = e.dataTransfer.getData('application/x-ubu-'+row.parentElement.id);
      if (/^\d+$/.test(raw) && Number(raw) !== from) reorder(Number(raw),from);
    };
  }
  function thumbnail(ref,alt='') {
    const img = new Image();
    img.alt = alt; img.loading = 'lazy'; img.draggable = false;
    if (ref) img.src = '/api/art/'+ref.split('.').at(-1);
    else img.src = '/assets/ububall-logo.svg';
    return img;
  }
  function tile(title,subtitle,visual,...buttons) {
    const box = node('div','','tile'), actions = node('div','','row');
    actions.append(...buttons);
    box.append(visual,node('strong',title),node('p',subtitle),actions);
    return box;
  }
  function compare(left,right,a,b) {
    const pair = node('div','','compare');
    pair.append(tile(left,'',a),tile(right,'',b));
    show('Compare designs',pair);
  }
  // Generate the 32 real texture samples only on demand.
  const swatches = [];
  function materials(active,select) {
    const grid = node('div','','swatches');
    for (const [i,name] of ubu.TEXTURES.entries()) {
      const b = action(name,()=>{ close(); select(i); });
      if (!swatches[i]) {
        const svg = ubuRender.packMaterial(name,25,'#6576bd');
        swatches[i] = 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg));
      }
      const img = new Image();
      img.loading = 'lazy'; img.src = swatches[i]; img.alt = '';
      b.prepend(img); b.setAttribute('aria-pressed',i===active); grid.append(b);
    }
    show('Materials',grid);
  }
  return {node,action,show,close,pane,sortable,thumbnail,tile,compare,materials};
})();

// Store references to uploaded assets, never raw image files or redemption codes.
// A revision gets its own slot tied to its base, separate from new designs.
function createDrafts({owner, read, load, notify}) {
  const {action,node,show,close} = studioUI;
  const $ = id => document.getElementById(id);
  const prefix = 'ububall:studio:'+owner+':';
  const slots = {}, dirty = new Set();
  let current, timer, paused = false;
  const key = type => prefix+(slots[type] || type);
  const get = name => JSON.parse(localStorage.getItem(name) || 'null');
  const status = text => { $('saved').textContent = text; };
  function save(type) {
    if (!dirty.has(type)) return true;
    try {
      const data = read(type);
      const name = key(type);
      const entry = {type,data,label:get(name)?.label,updated:Date.now()};
      localStorage.setItem(name,JSON.stringify(entry));
      dirty.delete(type);
      if (type===current) status('Saved on device');
      return true;
    } catch (e) {
      if (type===current) status('Unsaved changes');
      $('saved').title = e.message;
      return false;
    }
  }
  function flush() { clearTimeout(timer); for (const type of dirty) save(type); }
  function changed(type) {
    if (paused || !type) return;
    dirty.add(type);
    if (type===current) status('Saving…');
    clearTimeout(timer); timer=setTimeout(flush,450);
  }
  function select(type) {
    current=type;
    const revision = type?.includes('/');
    for (const id of ['drafts','new-design','draft']) $(id).hidden=!!revision;
    status(dirty.has(type)?'Unsaved changes':type && get(key(type))?'Saved on device':'');
  }
  function open(type,entry,slot=type) {
    paused=true;
    try {
      load(type,entry?.data);
      slots[type]=slot;
      if (type===current) select(type);
    } finally { paused=false; }
  }
  function guard(type) {
    if (!save(type)) throw Error('Finish the current edit before switching drafts. '+$('saved').title);
  }
  function fresh(type,data) {
    guard(type);
    open(type,{data},type+':'+crypto.randomUUID());
    if (data) changed(type);
  }
  function published(type) {
    dirty.delete(type);
    localStorage.removeItem(key(type));
    slots[type]=type+':'+crypto.randomUUID();
    if (type===current) status('Published');
  }
  $('new-design').onclick = () => {
    try { fresh(current); } catch (e) { notify(e.message); }
  };
  $('draft').onclick = async () => {
    const type=current;
    const label=await gameUi.ask({title:'Save a separate draft',input:{value:readName(type),maxLength:64}});
    if (!label) return;
    try {
      guard(type);
      const slot=type+':'+crypto.randomUUID();
      localStorage.setItem(prefix+slot,JSON.stringify({type,data:read(type),label:label.trim(),updated:Date.now()}));
      slots[type]=slot; select(type); notify('Saved '+label+'.');
    } catch (e) { notify(e.message); }
  };
  function readName(type) { try { return read(type).name || ''; } catch { return ''; } }
  function list(type) {
    return Object.keys(localStorage).filter(k=>k===prefix+type || k.startsWith(prefix+type+':'))
      .map(k=>({...get(k),slot:k.slice(prefix.length)})).sort((a,b)=>b.updated-a.updated);
  }
  function browse() {
    const type=current;
    try { guard(type); } catch (e) { notify(e.message); return; }
    const rows=node('div','','draft-list');
    for (const item of list(type)) {
      const active=key(type)===prefix+item.slot;
      const row=node('div','','row');
      const title=item.label || item.data.name || 'Untitled';
      row.append(node('strong',title),node('span',new Date(item.updated).toLocaleString()),
        active?node('strong','Current'):action('Open',()=>{open(type,item,item.slot); close();}));
      if (!active) row.append(action('Delete',async()=>{
        if (await gameUi.confirm({title:'Delete draft?',message:title,confirmLabel:'Delete'})) {
          localStorage.removeItem(prefix+item.slot); browse();
        }
      }));
      rows.append(row);
    }
    if (!rows.childElementCount) rows.append(node('p','No drafts saved on this device.'));
    show(type==='design'?'Character drafts':'Pack drafts',rows);
  }
  $('drafts').onclick=browse;
  function start(type) {
    const entry=list(type)[0];
    if (entry) open(type,entry,entry.slot);
    else if (type==='design') {
      const old='ububall:edition-draft:'+owner, data=get(old);
      open(type,{data});
      if (data) { changed(type); if (save(type)) localStorage.removeItem(old); }
    }
  }
  function resume(type) {
    const entry=get(key(type));
    if (entry) { open(type,entry); notify('Resumed your unpublished revision.'); }
  }
  addEventListener('pagehide',flush);
  document.addEventListener('visibilitychange',()=>{ if(document.hidden) flush(); });
  addEventListener('beforeunload',e=>{
    flush();
    if (dirty.size || document.querySelector('#crop[open],#audio-edit:not([hidden])')) {
      e.preventDefault(); e.returnValue=true;
    }
  });
  return {start,changed,select,guard,published,fresh,resume,flush};
}
