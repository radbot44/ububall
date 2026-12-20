import { QRCodeMinimal } from '@liquid-js/qrcode-generator';
import { zipSync, strToU8 } from 'fflate';

window.createDistribution = ({ run, notify }) => {
  const $ = id => document.getElementById(id);
  const url = code => ubuPackDesign.link(code.text, location.origin);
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
  function qr(code, pack, art, card) {
    const matrix = new QRCodeMinimal(0,'M');
    matrix.addData(url(code)); matrix.make();
    const n = matrix.getModuleCount(), size = n+8;
    let path = '';
    for (let i=0;i<n;i++) for (let j=0;j<n;j++) if (matrix.isDark(i,j)) path += 'M'+(j+4)+' '+(i+4)+'h1v1h-1z';
    const step = Math.floor((card ? 695 : 1300)/size), side = size*step;
    const width = card ? 1080 : side, height = card ? 1440 : side;
    const svg = el('svg',{width,height,viewBox:'0 0 '+width+' '+height});
    const rect = (x,y,width,height,fill) => el('rect',{x,y,width,height,fill});
    svg.append(rect(0,0,width,height,card?'#151626':'white'));
    const y = card ? 595 : 0, x = Math.floor((width-side)/2);
    if (card) {
      const label = (text,y,font,fill,mono=false) => {
        const length = [...text].length;
        const attrs = {x:540,y,'text-anchor':'middle','font-family':mono?'monospace':'sans-serif',
          'font-size':font,'font-weight':700,fill};
        if (length*font*.64>970) Object.assign(attrs,{textLength:970,lengthAdjust:'spacingAndGlyphs'});
        svg.append(el('text',attrs,text));
      };
      label('UBUBALL   /   SPECIAL EDITION',70,34,'#ffbf78');
      if (art) svg.append(el('image',{x:325,y:73,width:430,height:430,href:art}));
      else label('UbuBall',320,132,'#ffbf78');
      label(pack.spec.name,545,64,'white');
      label('Scan to redeem  ·  ububall.com/redeem',1320,39,'#ffbf78');
      const chars = [...code.text], rows = Math.ceil(chars.length / 44);
      for (let i=0;i<rows;i++) label(chars.slice(44*i,44*i+44).join(''),(rows===1 ? 1390 : 1358)+i*31,rows===1 ? 49 : 29,'white',true);
    }
    svg.append(rect(x,y,side,side,'white'),el('path',{d:path,transform:'translate('+x+' '+y+') scale('+step+')',
      fill:'black','shape-rendering':'crispEdges'}));
    return svg;
  }
  async function file(svg,format) {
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
  function show(pack,codes,recoverable) {
    clear();
    const poster = pack.poster || pack.spec.wrapper;
    const artwork = () => poster ? ubuEditions.artwork(poster) : null;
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
          const svg = qr(code,pack,null,false);
          for (const format of ['svg','png']) files[code.id+'.'+format] = new Uint8Array(await (await file(svg,format)).arrayBuffer());
        }
        download('pack-codes.zip',new Blob([zipSync(files,{level:0})],{type:'application/zip'}));
      }),button('Print cards',async ()=>{
        const art = await artwork(), sheets = $('sheets');
        sheets.replaceChildren();
        for (let i=0;i<codes.length;i+=4) {
          const page = document.createElement('div');
          page.append(...codes.slice(i,i+4).map(c=>qr(c,pack,art,true)));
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
          const art = await artwork();
          const draw = card => {
            const svg = qr(code,pack,art,card);
            $('share-art').replaceChildren(svg);
            $('share-actions').replaceChildren(button(card?'Plain QR':'Branded card',()=>draw(!card)),
              ...['png','svg'].map(f=>button('Save '+f.toUpperCase(),async ()=>download((card?'card-':'qr-')+code.id+'.'+f,await file(svg,f)))));
          };
          draw(false); $('share-dialog').showModal();
        }));
      $('share-codes').append(row);
    }
  }
  window.addEventListener('afterprint',()=>{ $('sheets').hidden = true; $('sheets').replaceChildren(); });
  return {show,clear};
};
