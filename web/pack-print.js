'use strict';
// Flat print coordinates in the existing pack scene's 600-unit space.
globalThis.ubuPrint = (() => {
  function initial() {
    const design = ubuPackDesign.defaults();
    design.layers.push({ ...ubuPackDesign.layer('logo'), y:42, w:82, h:20 },
      { ...ubuPackDesign.layer('title'), name:'Pack name', y:65, w:80, h:8, stroke:7 });
    return design;
  }
  const boxes = {
    booster: [210,312], starter: [524,264], plastic: [220,270], foil: [230,230],
    egg: [186,236], gumball: [224,224,0,10], envelope: [250,160,0,16],
    gift: [192,134,-14,49], cookie: [224,200], blob: [224,224]
  };
  const image = async src => {
    if (!src) throw Error('Pack image unavailable.');
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
  };
  const cache = new Map();
  function load(key, source) {
    if (!cache.has(key)) {
      const task = Promise.resolve().then(source).then(image);
      if (cache.size >= 36) cache.delete(cache.keys().next().value);
      cache.set(key, task);
      task.catch(() => cache.delete(key));
    }
    return cache.get(key);
  }
  const radians = n => n * Math.PI / 180;
  async function prepare(data, title, sampleColors) {
    const d = ubuPackDesign.normalize(data);
    const [w,h] = boxes[d.shape], plate = document.createElement('canvas');
    const scale = 1024 / Math.max(w,h);
    plate.width = Math.round(w * scale); plate.height = Math.round(h * scale);
    const c = plate.getContext('2d');
    c.scale(plate.width / w, plate.height / h);
    const a = radians(d.angle), x = Math.cos(a)*w/2, y = Math.sin(a)*h/2;
    const gradient = c.createLinearGradient(w/2-x,h/2-y,w/2+x,h/2+y);
    const stops = sampleColors || [d.base,d.accent];
    stops.forEach((color,i) => gradient.addColorStop(i/(stops.length-1),color));
    c.fillStyle = d.gradient ? gradient : d.base;
    c.globalAlpha = d.mode === 'replace' || d.shape === 'booster' ? 1 : .55;
    c.fillRect(0,0,w,h);
    if (d.material >= 0 && d.intensity) {
      const texture = ubu.TEXTURES[d.material];
      const surface = await load([texture,d.materialAngle,d.base].join(':'), () => {
        const svg = ubuRender.packMaterial(texture,d.materialAngle,d.base);
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      });
      c.globalAlpha = d.intensity / 100;
      c.drawImage(surface,0,0,w,h);
    }
    const assets = await Promise.all(d.layers.map(l => {
      if (!l.visible) return;
      if (l.kind === 'logo') return load('logo', () => 'assets/ububall-logo.svg');
      if (l.image) return load(l.image, () => ubuEditions.artwork(l.image));
      return document.fonts.load('800 30px "' + l.font + '"').then(() => null);
    }));
    d.layers.forEach((l,i) => {
      if (!l.visible) return;
      const lw = w*l.w/100, lh = h*l.h/100, img = assets[i];
      c.save(); c.translate(w*l.x/100,h*l.y/100); c.rotate(radians(l.rotation));
      c.globalAlpha = l.opacity / 100; c.globalCompositeOperation = l.blend;
      if (l.kind === 'logo') {
        const ratio = Math.min(lw / img.naturalWidth,lh / img.naturalHeight);
        const width = img.naturalWidth * ratio, height = img.naturalHeight * ratio;
        c.drawImage(img,-width/2,-height/2,width,height);
      }
      else if (img) {
        c.drawImage(img,img.naturalWidth*l.left/100,img.naturalHeight*l.top/100,
          img.naturalWidth*(100-l.left-l.right)/100,img.naturalHeight*(100-l.top-l.bottom)/100,-lw/2,-lh/2,lw,lh);
      } else {
        const text = l.kind === 'title' ? title : l.text;
        c.font = '800 ' + lh + 'px "' + l.font + '",sans-serif';
        c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
        c.strokeStyle = l.outline; c.fillStyle = l.color;
        if (l.stroke) { c.lineWidth = lh*l.stroke/100; c.strokeText(text,0,0,lw); }
        c.fillText(text,0,0,lw);
      }
      c.restore();
    });
    const clip = d.sound === 'custom' && d.audio ? { hash: d.audio, loop: false } : null;
    return { d, plate, clip, w, h, sampleColors };
  }
  function draw(print, c, pointer, cx = 0, cy = 0) {
    if (!print) return;
    const { w,h,d,plate } = print;
    c.save(); c.translate(cx - w/2,cy - h/2); c.drawImage(plate,0,0,w,h);
    const light = (colors, alpha) => {
      const g = c.createLinearGradient((pointer-.5)*w,0,(pointer+1.5)*w,h);
      colors.forEach((s,i) => g.addColorStop(i/(colors.length-1),s));
      c.save(); c.globalAlpha *= alpha/100; c.fillStyle = g; c.fillRect(0,0,w,h); c.restore();
    };
    if (d.holo) light(['#ff437177','#fcd971aa','#58ecbd88','#4dbafdaa','#aa64ff99','#f671b477'], d.holo);
    if (d.shine) light(['#0004','#fff0','#fff1','#fff9','#fff0','#0002','#fff4','#fff0','#0005'],d.shine);
    c.restore();
  }
  function particles(c,d,t) {
    if (d.reveal === 'none' || !d.particles || t <= 0 || t >= 1) return;
    c.save(); c.globalAlpha = Math.min(1,(1-t)*3); c.fillStyle = d.fxColor;
    for (let i = 0; i < d.particles; i++) {
      const angle = i*2.4, r = (120 + i%11*17)*Math.sqrt(t);
      c.save(); c.translate(Math.cos(angle)*r, Math.sin(angle)*r*.8 + t*t*110-45); c.rotate(i+t*7);
      if (d.reveal === 'stars') {
        c.beginPath();
        for (let j=0;j<10;j++) c.lineTo(Math.cos(j*.628)*(j%2?2:6),Math.sin(j*.628)*(j%2?2:6));
        c.fill();
      } else c.fillRect(-1.5,-4,3,d.reveal === 'burst'? 12 : 6);
      c.restore();
    }
    c.restore();
  }
  return { initial, prepare, boxes, draw, particles, image };
})();
