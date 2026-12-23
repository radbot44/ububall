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
      measure.font = 'italic 800 '+size+'px "'+font+'"';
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
  // The panels and the pack are one picture for the whole batch, drawn like the rest of the game (ububall-mould.js)
  // at twice the card's size. Everything that must scan or be typed in stays vector.
  const SCALE = 2;
  function panels(name,art,logo) {
    const M = ububallMould, canvas = document.createElement('canvas'), c = canvas.getContext('2d');
    canvas.width = 1080*SCALE; canvas.height = 1440*SCALE; c.scale(SCALE,SCALE);
    M.slab(c,[[36,40],[1044,32],[1044,462],[36,494]],{color:'#ff9954',u:2,r:34,depth:26});
    M.slab(c,[[64,68],[434,65],[420,176],[64,179]],{color:'#222630',u:1.2,r:20,depth:14});
    c.drawImage(logo,92,79,300,98);
    const {size,lines} = fitTitle(name,art?500:900), start = 352-(lines.length-1)*size*.5;
    M.lettering(c,'Special Edition',72,220,40,{align:'left',width:500,tilt:-1.8,fill:'#ffe06b'});
    lines.forEach((line,i)=>M.lettering(c,line,72,start+i*size,size,{align:'left',width:art?510:920,tilt:-1.8}));
    if (art) {
      // The pack stands proud of its panel, on a hard black edge like the lettering.
      c.save(); c.translate(808,284); c.rotate(.16);
      const edge = document.createElement('canvas'), e = edge.getContext('2d'); edge.width = edge.height = 560*SCALE;
      e.scale(SCALE,SCALE); e.drawImage(art,0,0,560,560); e.globalCompositeOperation = 'source-in'; e.fillStyle = M.INK; e.fillRect(0,0,560,560);
      for (let n=0;n<24;n++) c.drawImage(edge,-280+Math.cos(n*Math.PI/12)*6,-280+Math.sin(n*Math.PI/12)*6,560,560);
      for (let n=1;n<=16;n++) c.drawImage(edge,-280+n*.75+4,-280+n+5,560,560);
      c.drawImage(art,-280,-280,560,560); c.restore();
    }
    M.slab(c,[[36,1214],[1044,1206],[1044,1390],[36,1390]],{color:'#222630',u:1.6,r:30,depth:22});
    return canvas.toDataURL();
  }
  function decorate(svg,code,{picture}) {
    svg.append(el('image',{width:1080,height:1440,href:picture}));
    const label = (text,x,y,size,fill,limit=960,weight=800) => {
      measure.font = weight+' '+size+'px "'+font+'"';
      const width = measure.measureText(text).width;
      const attrs = {x,y,'font-family':font+', sans-serif','font-weight':weight,'font-size':size,'text-anchor':'middle',fill,'xml:space':'preserve'};
      if (width>limit) Object.assign(attrs,{textLength:limit,lengthAdjust:'spacingAndGlyphs'});
      svg.append(el('text',attrs,text));
    };
    label('Scan to redeem',540,598,60,'#191931');
    const letters = [...code.text], rows = Math.ceil(letters.length/32);
    const perLine = Math.ceil(letters.length/rows), lineSize = [0,66,48,34,27][rows];
    for (let i=0;i<rows;i++) label(letters.slice(perLine*i,perLine*(i+1)).join(''),540,
      1275+(i-(rows-1)/2)*lineSize*1.07+lineSize*.34,lineSize,'#fff',920,700);
    label('ububall.com/redeem',540,1367,34,'#ffb27d',920,700);
  }
  function qr(code,card) {
    const matrix = new QRCodeMinimal(0,'M');
    matrix.addData(url(code)); matrix.make();
    const n = matrix.getModuleCount(), size = n+8;
    let path = '';
    for (let i=0;i<n;i++) for (let j=0;j<n;j++) if (matrix.isDark(i,j)) path += 'M'+(j+4)+' '+(i+4)+'h1v1h-1z';
    const step = Math.floor((card ? 590 : 1300)/size), side = size*step;
    const width = card ? 1080 : side, height = card ? 1440 : side;
    const svg = el('svg',{width,height,viewBox:'0 0 '+width+' '+height});
    svg.append(el('rect',{width,height,fill:'white'}));
    const y = card ? Math.round(910-side/2) : 0, x = Math.floor((width-side)/2);
    if (card) decorate(svg,code,card);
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
    const [pack,mark] = await Promise.all([art && ubuPrint.image(art),ubuPrint.image(logo)]);
    return {picture:panels(name,pack,mark)};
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
