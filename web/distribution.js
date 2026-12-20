import { QRCodeMinimal } from '@liquid-js/qrcode-generator';
import { zipSync, strToU8 } from 'fflate';

window.createDistribution = ({ run, notify, cardArtwork }) => {
  const $ = id => document.getElementById(id);
  const url = code => code.preview ? location.origin+'/redeem' : ubuPackDesign.link(code.text, location.origin);
  const button = (text,action) => {
    const b = Object.assign(document.createElement('button'), { className:'quiet',textContent:text });
    run(b,action); return b;
  };
  const copy = async s => { await navigator.clipboard.writeText(s); notify('Copied.'); };
  const download = (name,blob) => {
    const a = document.createElement('a');
    a.download = name; a.href = URL.createObjectURL(blob); a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),15000);
  };
  const ns = 'http://www.w3.org/2000/svg';
  function el(tag, attrs, text) {
    const node = document.createElementNS(ns,tag);
    for (const [attr,value] of Object.entries(attrs)) node.setAttribute(attr,value);
    if (text) node.textContent = text;
    return node;
  }
  async function asset(name, text = false) {
    const response = await fetch('/assets/' + name);
    if (!response.ok) throw Error('Could not load ' + name);
    if (text) return response.text();
    const blob = await response.blob();
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  const font = 'Uburoom Sans';
  const measure = document.createElement('canvas').getContext('2d');
  // Fit the title once per batch. Allow up to four lines for long pack names.
  function fitTitle(name,width) {
    for (let size=92;size>=36;size-=4) {
      measure.font = '800 '+size+'px "'+font+'"';
      const lines = [];
      let line = '';
      for (const word of name.split(/\s+/)) {
        const next = line ? line+' '+word : word;
        if (measure.measureText(next).width<=width) { line=next; continue; }
        if (line) lines.push(line);
        line = word;
      }
      lines.push(line);
      if (lines.length*size<=204 && lines.every(s=>measure.measureText(s).width<=width)) return {size,lines};
    }
    // Long unbroken strings may have no natural word boundaries.
    const chars = [...name], lines = [];
    for (let i=0;i<chars.length;i+=16) lines.push(chars.slice(i,i+16).join(''));
    return {size:46,lines};
  }
  // Keep the QR and type vector sharp on paper. The exported SVG also has to
  // work by itself, with no access to the admin page's fonts or images.
  function decorate(svg,code,{art,logo,title},id) {
    const ink = '#191931', orange = '#ffb974';
    const add = (tag,attrs,text) => svg.append(el(tag,attrs,text));
    const sky = el('linearGradient',{id,x2:'100%',y2:'40%'});
    for (const [offset,color] of [[0,'#171734'],[.5,'#302565'],[1,'#993e91']])
      sky.append(el('stop',{offset,'stop-color':color}));
    const defs = el('defs',{}); defs.append(sky); svg.append(defs);
    add('path',{d:'M0 0H1080V464L0 506Z',fill:'url(#'+id+')'});
    add('path',{d:'M540 484L1080 52V465Z',fill:'#ff718e',opacity:.34});
    add('path',{d:'M660 479L1080 254V465Z',fill:'#ff9674',opacity:.6});
    add('path',{d:'M0 494L1080 452V469L0 511Z',fill:'#ff9656'});
    add('path',{d:'M0 494L650 469L595 488L0 511Z',fill:'#ff678f'});
    for (const [x,y,r] of [[526,86,16],[645,158,27],[1014,332,23],[606,408,13],[970,63,10],[544,162,8]]) {
      if (!art && x<970 && y>220) continue;
      add('path',{d:'M0 -1Q.1 -.1 1 0Q.1 .1 0 1Q-.1 .1 -1 0Q-.1 -.1 0 -1',
        fill:r>20 ? orange : 'white', transform:'translate('+x+' '+y+') scale('+r+')'});
    }
    add('image',{x:52,y:32,width:330,height:108,href:logo});
    if (art) add('image',{x:566,y:0,width:500,height:500,href:art,transform:'rotate(9 816 250)'});
    const label = (text,x,y,size,fill,limit=960,weight=800,start=false) => {
      measure.font = weight+' '+size+'px "'+font+'"';
      const width = measure.measureText(text).width;
      const attrs = {x,y,'font-family':font+', sans-serif','font-weight':weight,'font-size':size,
        'text-anchor':start?'start':'middle',fill,'xml:space':'preserve'};
      if (width>limit) Object.assign(attrs,{textLength:limit,lengthAdjust:'spacingAndGlyphs'});
      add('text',attrs,text);
    };
    label('SPECIAL EDITION',60,211,34,orange,520,700,true);
    const {size,lines} = title;
    const start = 321 - (lines.length-1)*size*.51 + size*.34;
    lines.forEach((line,i)=>label(line,56,start+i*size*1.02,size,'white',art?514:900,800,true));
    label('Scan to redeem',540,589,66,ink);
    add('path',{d:'M42 1220H1038',stroke:'#c9c8d7','stroke-width':4,'stroke-dasharray':'14 12'});
    const letters = [...code.text], rows = Math.ceil(letters.length/32);
    const perLine = Math.ceil(letters.length/rows), lineSize = [0,66,52,37,29][rows];
    for (let i=0;i<rows;i++) label(letters.slice(perLine*i,perLine*(i+1)).join(''),540,
      1294+(i-(rows-1)/2)*lineSize*1.07+lineSize*.34,lineSize,ink,972,700);
    label('ububall.com/redeem',540,1400,39,'#59449a',960,700);
  }
  let serial = 0;
  function qr(code,card) {
    const matrix = new QRCodeMinimal(0,'M');
    matrix.addData(url(code)); matrix.make();
    const n = matrix.getModuleCount(), size = n+8;
    let path = '';
    for (let i=0;i<n;i++) for (let j=0;j<n;j++) if (matrix.isDark(i,j)) path += 'M'+(j+4)+' '+(i+4)+'h1v1h-1z';
    const step = Math.floor((card ? 610 : 1300)/size), side = size*step;
    const width = card ? 1080 : side, height = card ? 1440 : side;
    const svg = el('svg',{width,height,viewBox:'0 0 '+width+' '+height});
    svg.append(el('rect',{width,height,fill:'white'}));
    const y = card ? Math.round(904-side/2) : 0, x = Math.floor((width-side)/2);
    if (card) decorate(svg,code,card,'sky-'+(++serial));
    svg.append(el('path',{d:path,transform:'translate('+x+' '+y+') scale('+step+')',
      fill:'black','shape-rendering':'crispEdges'}));
    return svg;
  }
  async function file(svg,format) {
    if (svg.querySelector('text')) {
      svg = svg.cloneNode(true);
      const [data,license] = await Promise.all([asset('UburoomSans-Variable.woff2'),asset('UburoomSans-OFL.txt',true)]);
      svg.prepend(el('metadata',{},license),el('style',{},
        '@font-face{font-family:"'+font+'";font-weight:300 800;src:url("'+data+'") format("woff2")}'));
    }
    const xml = new XMLSerializer().serializeToString(svg);
    if (format === 'svg') return new Blob([xml],{type:'image/svg+xml'});
    const img = await ubuPrint.image('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(xml));
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img,0,0);
    return new Promise(resolve=>c.toBlob(resolve));
  }
  function clear() {
    for (const id of ['share-art','share-actions','share-tools','share-codes','sheets']) $(id).replaceChildren();
    $('sheets').hidden = true;
  }
  async function branding(name,art) {
    const [logo] = await Promise.all([asset('ububall-logo.svg'),
      document.fonts.load('800 92px "'+font+'"'),document.fonts.load('700 66px "'+font+'"')]);
    await Promise.all([art,logo].filter(Boolean).map(ubuPrint.image));
    return {art,logo,title:fitTitle(name,art?514:900)};
  }
  async function preview(name,art) {
    return qr({text:'SAMPLE · NOT A CODE',preview:true},await branding(name,art));
  }
  function show(pack,codes,recoverable) {
    clear();
    let ready;
    async function artwork() {
      if (ready) return ready;
      ready = await branding(pack.spec.name,await cardArtwork(pack));
      return ready;
    }
    $('save-warning').textContent = recoverable ? 'An encrypted copy is available in code history.' :
      'Save these codes now. Only hashes are stored.';
    $('output').hidden = false;
    $('generated').value = codes.map(c=>c.text).join('\n');
    $('code-ids').textContent = 'Code IDs in order · '+codes.map(c=>c.id.slice(0,8)).join(' · ');
    function csv() {
      const field = text => '"' + (/^[=+@-]/.test(text) ? "'" : '') + text.replaceAll('"','""') + '"';
      return ['ID,Code,Link',...codes.map(c=>[c.id,c.text,url(c)].map(field).join(','))].join('\r\n');
    }
    $('share-tools').append(button('Copy links',()=>copy(codes.map(url).join('\n'))),
      button('CSV',()=>download('pack-links.csv',new Blob([csv()],{type:'text/csv;charset=utf-8'}))),
      button('ZIP of QR codes',async ()=>{
        const files = {'links.csv':strToU8(csv())};
        for (const code of codes) {
          const svg = qr(code);
          for (const format of ['svg','png']) files[code.id+'.'+format] = new Uint8Array(await (await file(svg,format)).arrayBuffer());
        }
        download('pack-codes.zip',new Blob([zipSync(files,{level:0})],{type:'application/zip'}));
      }),button('Print cards',async ()=>{
        const art = await artwork(), sheets = $('sheets');
        sheets.replaceChildren();
        for (let i=0;i<codes.length;i+=4) {
          const page = document.createElement('div');
          for (const code of codes.slice(i,i+4)) {
            const trim = document.createElement('div');
            trim.append(qr(code,art));
            page.append(trim);
          }
          sheets.append(page);
        }
        sheets.hidden = false;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        window.print();
      }));
    for (const code of codes) {
      const row = document.createElement('div'); row.className = 'row';
      row.append(code.text,button('Copy code',()=>copy(code.text)),button('Copy link',()=>copy(url(code))),
        button('Show QR',async ()=>{
          const draw = async card => {
            const svg = qr(code,card && await artwork());
            $('share-art').replaceChildren(svg);
            $('share-actions').replaceChildren(button(card?'Plain QR':'Branded card',()=>draw(!card)),
              ...['png','svg'].map(f=>button('Save '+f.toUpperCase(),async ()=>download((card?'card-':'qr-')+code.id+'.'+f,await file(svg,f)))));
          };
          await draw(false); $('share-dialog').showModal();
        }));
      $('share-codes').append(row);
    }
  }
  window.addEventListener('afterprint',()=>{ $('sheets').hidden = true; $('sheets').replaceChildren(); });
  return {show,clear,preview};
};
