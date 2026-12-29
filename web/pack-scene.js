'use strict';
// Painted 2D wrappers (cellophane, foil, blob, gumball capsule, egg, gift box, fortune cookie,
// wax-sealed envelope, horizontal foil and vertical booster). No 3D engine or geometry.
(() => {
  const clamp = n => Math.max(0, Math.min(1, n));
  const ease = (a, b, t) => { const x = clamp((t - a) / (b - a)); return x * x * (3 - 2 * x); };
  const mix = (a, b, t) => a + (b - a) * t;
  // Flat artwork for printed paper, candy moulds and toy parts. The two
  // overlapping eye discs and bar follow the ball's proportions. These are
  // illustrations only. Actual revealed faces always come from the pack.
  const inkBlack = '#14152a';
  const looks = ['watch','dizzy','wink','hit','mark'];
  const spiral = new Path2D();
  for (let i=0;i<=42;i++) {
    const a=i*.26,r=1+i*.29;
    spiral.lineTo(Math.cos(a)*r,Math.sin(a)*r);
  }
  function printFace(c,x,y,r,look='mark',eyes='#fffaf0',mouth='#ff7197',pupil=inkBlack,gaze=0) {
    c.save();c.translate(x,y);c.scale(r/50,r/50);
    c.lineCap=c.lineJoin='round';
    for(const side of [-1,1]) {
      c.save();c.translate(side*17,-10);c.scale(-side,1);
      c.fillStyle=c.strokeStyle=eyes;
      if(look==='mark'){
        c.beginPath();c.arc(0,0,13.85,0,7);c.lineWidth=10.1;c.stroke();
      }else{
        c.beginPath();c.arc(0,0,18.9,0,7);c.fill();
        c.fillStyle=c.strokeStyle=pupil;
        if(look==='dizzy'){
          c.lineWidth=3.8;c.stroke(spiral);
        }else if(look==='hit'||look==='wink'&&side<0) {
          c.lineWidth=5;c.beginPath();c.moveTo(-8,-6);c.lineTo(6,0);c.lineTo(-8,6);c.stroke();
        }else{
          c.beginPath();c.arc(-side*gaze*8,-1,look==='wink'?8:6.8,0,7);c.fill();
        }
      }
      c.restore();
    }
    c.fillStyle=mouth;
    if(look==='mark')c.fillRect(-21.7,13.6,43.4,15.2);
    else {
      c.beginPath();c.roundRect(-20,14,40,look==='hit'?9:16,3);
      c.fill();c.lineWidth=3;c.strokeStyle=pupil;c.stroke();
    }
    c.restore();
  }
  // Light from the upper left picks out the lip of the raised ink.
  function press(c,x,y,r,light,shade,ink) {
    const s=r*.09;
    printFace(c,x+s,y+s,r,'mark',shade,shade);
    printFace(c,x-s,y-s,r,'mark',light,light);
    printFace(c,x,y,r,'mark',ink,ink);
  }
  function paleBackground(color) {
    if (!color.startsWith('#')) return false;
    const rgb = parseInt(color.slice(1),16);
    return .299*(rgb>>16)+.587*((rgb>>8)&255)+.114*(rgb&255)>190;
  }
  // Re-ink just the eyes, keeping the brand SVG's exact crop and mouth.
  let darkMark;
  function darkEyedMark(mark) {
    if (!darkMark) {
      darkMark = document.createElement('canvas');
      darkMark.width = mark.naturalWidth; darkMark.height = mark.naturalHeight;
      const c = darkMark.getContext('2d');
      c.drawImage(mark,0,0);
      c.globalCompositeOperation = 'source-atop';
      c.fillStyle = '#333352';
      c.fillRect(0,0,darkMark.width,darkMark.height*.63);
    }
    return darkMark;
  }
  function candyFace(c,r,color,look) {
    const pale = paleBackground(color);
    if (look==='mark' && color.toLowerCase()==='#ff7197') {
      c.fillStyle='#762844';
      c.fillRect(-.49*r,.22*r,.98*r,.41*r);
    }
    printFace(c,0,0,r,look,pale?'#333352':'#fffaf0','#ff7197',pale?'#fffaf0':inkBlack,.36);
  }
  function player(c,x,y,r,color,look,angle=0) {
    c.save();c.translate(x,y);c.rotate(angle);
    c.beginPath();c.arc(0,0,r,0,7);
    c.fillStyle=color;c.fill();c.lineWidth=r*.085;c.strokeStyle=inkBlack;c.stroke();
    candyFace(c,r,color,look);
    c.restore();
  }
  // Distances are in wrapper coordinates, independent of the camera and pixel density.
  const games = {
    egg:      { name: 'Speckled egg', action: 'Crack it', hint: 'Tap the shell to crack it', play: 'Tap to split or flick a piece', steps: 3 },
    foil:     { name: 'Round foil', action: 'Dent it', hint: 'Press to dent or drag to tear', play: 'Keep denting and tearing the foil', steps: 3 },
    blob:     { name: 'Powdered alloy', action: 'Pull apart', hint: 'Pull the colors apart', play: 'Push the colors back together', distance: 74 },
    gumball:  { name: 'Gumball capsule', action: 'Spin it', hint: 'Slide right to open, left to tighten', play: 'Flick the balls or slide the rim left', steps: 7, distance: 216 },
    plastic:  { name: 'Cellophane', action: 'Roll it', hint: 'Roll up and down or flick the ends', play: 'Spin it or tug the loose ends', steps: 8, distance: 320 },
    gift:     { name: 'Gift box', action: 'Untie it', hint: 'Pull the ribbon', play: 'Whip the ribbon or toss the lid', steps: 4, distance: 178 },
    cookie:   { name: 'Fortune cookie', action: 'Squeeze', hint: 'Hold to squeeze', play: 'Tug the slip or flick a cookie half', steps: 6 },
    envelope: { name: 'Wax envelope', action: 'Flick it', hint: 'Flick the wax seal away', play: 'Tap the envelope to reseal it', steps: 4 },
    starter:  { name: 'Bonus Pack', action: 'Rip it', hint: 'Tear across from either side', play: 'Flick the ubus or bend the foil', steps: 11, distance: 440 },
    booster:  { name: 'Vertical booster', action: 'Push up', hint: 'Push up to pop, down to smooth', play: 'Flick the ubus around', steps: 8, distance: 185 }
  };
  let sharedGrainCanvas = null, sharedNoise = null;
  function getSharedGrain() {
    if (!sharedGrainCanvas) {
      sharedGrainCanvas = document.createElement('canvas');
      sharedGrainCanvas.width = sharedGrainCanvas.height = 128;
      const gCtx = sharedGrainCanvas.getContext('2d'), pixels = gCtx.createImageData(128, 128);
      sharedNoise = crypto.getRandomValues(new Uint8Array(128 * 128));
      for (let i = 0; i < sharedNoise.length; i++) {
        const value = sharedNoise[i] < 128 ? 0 : 255;
        pixels.data.set([value, value, value, 3 + sharedNoise[i] % 9], i * 4);
      }
      gCtx.putImageData(pixels, 0, 0);
    }
    return sharedGrainCanvas;
  }

  const boltShapes = [
    'M0 0 L12 -8 L17 2 L29 -9 L41 -4',
    'M0 0 L14 -7 L11 3 L27 -4 L37 -13',
    'M0 0 L10 -10 L19 -4 L22 -12 L39 -8'
  ];
  const boltPaths = boltShapes.map(d => new Path2D(d));

  function makeElectricArcs(className) {
    const wrap = document.createElement('span');
    wrap.className = className;
    wrap.setAttribute('aria-hidden', 'true');
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '-64 -64 128 128');
    const rotation = Math.random() * 360;
    for (let i = 0; i < 4; i++) {
      const path = document.createElementNS(ns, 'path');
      const angle = rotation + i * 90 + Math.random() * 22;
      const scale = .72 + Math.random() * .18;
      path.setAttribute('d', boltShapes[Math.floor(Math.random() * boltShapes.length)]);
      path.setAttribute('transform', `rotate(${angle}) translate(-14 -40) scale(${scale})`);
      path.setAttribute('class', 'volt-arc');
      path.style.animationDuration = (1.05 + Math.random() * .85) + 's';
      path.style.animationDelay = -Math.random() * 2 + 's';
      svg.append(path);
    }
    wrap.append(svg);
    return wrap;
  }

  // Sample the same cubic as plasticSilhouette from the crown to the knot.
  // Each half-pixel column spins around the horizontal axis at its own radius.
  let plasticRadii;
  function rollRadii() {
    return Float32Array.from({length:512},(_,i)=>{
      const x=Math.abs((i+.5)/2-128);
      let lo=0,hi=1;
      for(let j=0;j<14;j++){
        const t=(lo+hi)/2, s=1-t;
        if(3*t*s*(108*s+100*t)+128*t*t*t<x)lo=t;
        else hi=t;
      }
      const t=(lo+hi)/2, s=1-t;
      return s*s*(112*s+336*t)+t*t*(42*s+12*t);
    });
  }
  // `across` is how many units of the picture the button is wide, with the wrapper in its middle. Without it the button is the whole
  // picture, 600 wide, and the wrapper sits a little high in it.
  function createPackScene(canvas, { preview = false, across, rinkView } = {}) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    let sheet = null, sheetCtx = null;
    let plasticPrint, plasticPrintCtx, plasticRoll, plasticRollCtx;
    let emboss = null, embossCtx = null;
    const ensureSheet = () => {
      if (!sheet) { sheet = document.createElement('canvas'); sheet.width = 1200; sheet.height = 720; sheetCtx = sheet.getContext('2d'); }
    };
    const ensurePlasticPrint = () => {
      if (plasticPrint) return;
      plasticRadii ||= rollRadii();
      plasticPrint = document.createElement('canvas');
      plasticPrint.width = 440; plasticPrint.height = 1080;
      plasticPrintCtx = plasticPrint.getContext('2d');
      plasticRoll = document.createElement('canvas');
      plasticRoll.width = 440; plasticRoll.height = 540;
      plasticRollCtx = plasticRoll.getContext('2d');
    };
    const ensureEmboss = () => {
      if (!emboss) { emboss = document.createElement('canvas'); emboss.width = emboss.height = 320; embossCtx = emboss.getContext('2d'); }
    };
    let frame = 0, progress = 0, started = 0, finish = null, count = 5, pointer = 0, pointerY = 0;
    let aimX = 0, aimY = 0, lastPaint = 0;
    let blobCanvas, blobCtx, blobPixels, blobColors = [], blobFaces = [], sampleFaces = [];
    let packHints = null, packCharge = 0, silhouetteReveal = false, practice = false, paintClock = 0;
    const CHARGE_POWER = [0, .16, .34, .56, .78, 1];
    const chargeRolls = new Uint16Array(192);
    let previewDirty = true;
    const chargePower = () => CHARGE_POWER[packCharge] || 0;
    const chargePulse = (speed = .0052, shift = 0) => .84 + .16 * Math.sin(paintClock * speed + shift);
    let print = null, snapshot = false, soundSource, generation = 0;
    let drawn = { x: .5, y: .5, unit: 1 / 600, wrapper: 1 / 600 }; // Canvas origin and scales for the fan and the wrapper.
    // Use the actual painted size, including rounding and the opening animation.
    const projectRink = t => rinkView(t, drawn.wrapper * canvas.clientWidth, ctx);
    const ink = (target, x, y) => { if (print) ubuPrint.draw(print, target, pointer, x, y); };
    let color, candyColors, previousColor = -1, currentType = null;
    let game = null;
    const reduced = typeof ububallArcade !== 'undefined' ? ububallArcade.motion : matchMedia('(prefers-reduced-motion: reduce)');
    const tokenCache = new Map();
    const mark = new Image();
    mark.onload = () => { tokenCache.clear(); requestPaint(); };
    mark.src = 'assets/uburoom-oomark-brand.svg';
    const ububallLogo = new Image();
    ububallLogo.onload = requestPaint;
    ububallLogo.src = 'assets/ububall-logo.svg';

    // Fixed fine grain: shared across all pack scenes, so the material never sparkles at rest.
    const grain = getSharedGrain();
    const noise = sharedNoise;
    const grainPattern = ctx.createPattern(grain, 'repeat');

    function paletteColor(index) {
      if (typeof ubu !== 'undefined' && ubu.decode) {
        const dna = new Uint8Array(128); dna[8] = index << 3;
        return ubu.decode(dna).attributes.background.hex;
      }
      return '#3b82f6';
    }

    function tint(hex, amount) {
      const target = amount < 0 ? 0 : 255;
      return '#' + [1, 3, 5].map(i => Math.round(mix(parseInt(hex.slice(i, i + 2), 16), target, Math.abs(amount))).toString(16).padStart(2, '0')).join('');
    }

    function gradient(target, x1, y1, x2, y2, stops) {
      const g = target.createLinearGradient(x1, y1, x2, y2);
      for (const [at, value] of stops) g.addColorStop(at, value);
      return g;
    }

    function hintColors(target, spread = 58, reach = 125, hints = packHints) {
      if (!hints?.length) return;
      target.fillStyle = hints[0].background; target.fillRect(-135, -135, 270, 270);
      hints.forEach((hint, i) => {
        const angle = i * Math.PI * 2 / hints.length - Math.PI / 2, x = Math.cos(angle) * spread, y = Math.sin(angle) * spread;
        const wash = target.createRadialGradient(x, y, 12, x, y, reach);
        wash.addColorStop(0, hint.background); wash.addColorStop(.4, hint.background + 'dd'); wash.addColorStop(1, hint.background + '00');
        target.fillStyle = wash; target.fillRect(-135, -135, 270, 270);
      });
    }

    // Draw in the piece's own coordinate system, inheriting its clip and opacity.
    function edgeCharge(target, x1, y1, x2, y2, seed = 0) {
      if (!packCharge) return;
      const power = chargePower(), length = Math.hypot(x2 - x1, y2 - y1);
      target.save();
      target.translate((x1 + x2) / 2, (y1 + y2) / 2);
      target.rotate(Math.atan2(y2 - y1, x2 - x1));
      target.save();
      target.scale(length * .62, 13 + 22 * power);
      const glow = target.createRadialGradient(0, 0, 0, 0, 0, 1);
      glow.addColorStop(0, '#c4ecff');
      glow.addColorStop(.24, '#409eff');
      glow.addColorStop(.60, '#0066ff99');
      glow.addColorStop(1, '#0066ff00');
      target.globalAlpha *= (.44 + .42 * power) * chargePulse(.004, seed);
      target.fillStyle = glow;
      target.fillRect(-1, -1, 2, 2);
      target.restore();

      const roll = i => chargeRolls[i % chargeRolls.length] / 65536;
      for (let i = 0; i < Math.ceil(packCharge / 2); i++) {
        const index = seed * 11 + i * 19;
        const clock = paintClock / (360 + roll(index) * 270) + roll(index + 1);
        const phase = clock % 1;
        const intensity = phase < .23 ? 1 : phase > .30 && phase < .48 ? .65 : 0;
        if (!intensity && !reduced.matches) continue;
        const strike = index + Math.floor(clock) * 13;
        const bolt = boltPaths[Math.floor(roll(strike + 2) * boltPaths.length)];
        target.save();
        target.translate((roll(strike + 3) - .5) * length * .85, 0);
        target.rotate(-Math.PI / 2 + (roll(strike + 4) - .5) * 1.25);
        target.scale(.62 + power * .82, roll(strike + 5) < .5 ? -1 : 1);
        target.globalAlpha *= reduced.matches ? .72 : intensity;
        target.shadowColor = '#087bff';
        target.shadowBlur = 6;
        target.strokeStyle = '#368bff';
        target.lineWidth = 3.5;
        target.stroke(bolt);
        target.shadowBlur = 0;
        target.strokeStyle = '#dcf6ff';
        target.lineWidth = 1.65;
        target.stroke(bolt);
        target.restore();
      }
      target.restore();
    }

    // Pressurized Volt energy glowing along a wrapper's structural seam or fracture line.
    function voltSeam(target, pts, power, widthScale = 1) {
      if (!pts || pts.length < 2 || power <= 0) return;
      const pulse = chargePulse(.0058, pts[0].x * .03);
      const p = Math.min(1.25, power * pulse);
      const trace = () => {
        target.beginPath();
        target.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) target.lineTo(pts[i].x, pts[i].y);
      };
      target.save();
      target.lineCap = 'round';
      target.lineJoin = 'round';
      trace();
      target.shadowColor = '#0066ff';
      target.shadowBlur = (2 + 4 * p) * widthScale;
      target.strokeStyle = `rgba(0, 102, 255, ${(.18 + .44 * p).toFixed(3)})`;
      target.lineWidth = (1.8 + 2.4 * p) * widthScale;
      target.stroke();
      target.shadowBlur = 0;
      trace();
      target.strokeStyle = `rgba(77, 163, 255, ${(.30 + .52 * p).toFixed(3)})`;
      target.lineWidth = (.8 + 1.3 * p) * widthScale;
      target.stroke();
      trace();
      target.strokeStyle = `rgba(230, 245, 255, ${(.40 + .56 * p).toFixed(3)})`;
      target.lineWidth = (.4 + .65 * p) * widthScale;
      target.stroke();
      target.restore();
    }

    const emptyAt = {starter:.57,booster:.71};
    function openingSound(custom,from,seconds) {
      // The opening sounds share this start, so each lands on its step of the animation.
      if (navigator.userActivation?.hasBeenActive && print?.d.sound !== 'silent') {
        const sound = print?.d.sound;
        const ac = custom && ubuAudio.getAudioContext();
        if (currentType.lab) currentType.lab.reveal();
        else if (ac) {
          const gain = ac.createGain();
          gain.gain.value = .65 * ubuAudio.getSoundVolume();
          soundSource = ac.createBufferSource();
          soundSource.buffer = custom; soundSource.connect(gain); gain.connect(ac.destination);
          soundSource.onended = () => gain.disconnect();
          soundSource.start(0,0,Math.min(custom.duration,seconds*(1-from)));
        } else {
          const type = !sound || ['default','custom'].includes(sound) ? currentType?.sound || currentType?.id : sound;
          globalThis.ubuAudio?.playUnwrap?.(type === 'starter' ? 'foil' : type, seconds, { from });
        }
      }
    }

    function playGame({ key, fidget, surface = canvas.parentElement, onAction }) {
      const id = currentType.id;
      // The two printed packs open during play. Reveal only gathers the loose ubus.
      const opening = emptyAt[id] && {
        start: currentType.separationStart, empty: emptyAt[id],
        seconds: 1.26*100/(print?.d.speed || 100),
        async play() {
          const ticket=generation;
          const custom=print?.clip && await ubuAudio.prepareClip(print.clip);
          if (ticket===generation) openingSound(custom,opening.start,custom ? duration()/1000 : opening.seconds);
        }
      };
      function position(event) {
        const box = canvas.getBoundingClientRect(), unit = box.width * drawn.wrapper || 1;
        return { x: (event.clientX - box.left - box.width * drawn.x) / unit,
          y: (event.clientY - box.top - box.height * drawn.y) / unit };
      }
      let lastPulse = -Infinity;
      function feedback(kind, stage, force, details = {}) {
        if (document.hidden) return;
        // Impacts still feel different with audio muted. The platform owns the user's preference.
        const haptic = force > .83 ? 'medium' : force > .31 ? 'light' : null;
        const now = performance.now();
        if (haptic && kind !== 'slide' && kind !== 'rustle' && now-lastPulse > 60) {
          lastPulse = now;
          globalThis.ubuPlatform?.haptic(haptic);
        }
        if (print?.d.sound === 'silent') return;
        // The audio bus handles gesture unlock, including the first touch.
        const pan = (details.x ?? game?.drag?.x ?? 0) / 290;
        globalThis.ubuAudio?.playPack?.(kind, { ...details, pan, stage, wrapper:id, charge:packCharge, force, haptic:false });
      }
      game = createPackToy({ id, rule:currentType.lab?.rule || games[id], lab:currentType.lab, key, fidget, surface, onAction, count, balls:gumballs,
        shell: id === 'egg' ? eggOutline() : null, opening, position, reduced, feedback, paint:requestPaint });
      return game.done;
    }


    // A live wire jumps from the nearest moving piece to the fingertip.
    function arc(x, y, tx, ty, seed = 0) {
      if (!packCharge) return;
      const points = Array.from({ length: 9 }, (_, i) => {
        const u = i / 8, tick = Math.floor(paintClock / 68) + seed * 19;
        const jitter = n => i && i < 8 ? (chargeRolls[(tick + n) % 192] / 65536 - .5) * (9 + 19 * chargePower()) : 0;
        return { x: mix(x, tx, u) + jitter(i), y: mix(y, ty, u) + jitter(i + 10) };
      });
      voltSeam(ctx, points, .48 + .7 * chargePower(), 1.45);
    }

    // --- Plastic Cellophane Wrapper ---
    let plasticCreases = [];
    function setupPlastic() {
      const rolls = crypto.getRandomValues(new Uint16Array(150));
      plasticCreases = Array.from({ length: 30 }, (_, i) => {
        const r = j => rolls[i * 5 + j] / 65535;
        return { x: r(0) * 220 - 110, y: r(1) * 270 - 135, dx: r(2) * 65 - 32, dy: r(3) * 85 + 15, strength: .08 + r(4) * .25 };
      });
    }

    function plasticSilhouette(flat, target) {
      const y = (closed, opened) => mix(closed, opened, flat);
      target.beginPath(); target.moveTo(-128, y(-12, -135));
      target.bezierCurveTo(-100, y(-14, -135), -108, y(-112, -135), 0, y(-112, -135));
      target.bezierCurveTo(108, y(-112, -135), 100, y(-14, -135), 128, y(-12, -135));
      target.lineTo(128, y(12, 135));
      target.bezierCurveTo(100, y(14, 135), 108, y(112, 135), 0, y(112, 135));
      target.bezierCurveTo(-108, y(112, 135), -100, y(14, 135), -128, y(12, 135));
      target.closePath();
    }

    function plasticFilm(side, flat, untwist, target) {
      const end = game?.ends[+(side > 0)];
      // The fan grows as the knot releases. Leave room for its outermost
      // rib on the film even at the end of an outward tug.
      const tug = Math.min(side*(end?.x || 0), 47-untwist*22);
      const phase = side * (Math.PI * 2 + .18) * (1 - untwist) + (end?.y || 0)*.012*(1-flat);
      const swing = Math.sin(phase);
      // The gathers have depth. Seen edge-on, a twisted fan still shows
      // a narrow stack of folds instead of collapsing to a one-pixel line.
      const width = Math.hypot(Math.cos(phase), .24*swing);
      const ribs = [];
      for (let j = 0; j <= 12; j++) {
        const v = j / 6 - 1, rib = [];
        for (let k = 0; k <= 8; k++) {
          const u = k / 8;
          const closedX = 124 + u * (26 + 96 * Math.sqrt(Math.max(0, 1 - v * v)));
          const closedY = mix(v * 12, v * 88, ease(0, 1, u));
          const crinkle = (Math.sin(k * 1.7 + j * 2.3 + side) * 3 + Math.sin(k * .9 - j * 1.8) * 1.4) * u * (1 - flat * .55);
          rib.push({
            x: mix(closedX + (untwist*22+tug)*u, 124 + u * 154, flat) + u * v * swing * 10 + Math.sin(j * 2.7 + k * .7) * u * 2,
            y: (mix(closedY, v * 135, flat) + crinkle) * width + swing * u * (9 + Math.sin(j * 1.9 + side) * 3) + (end?.y || 0)*u*u*(1-flat)
          });
        }
        ribs.push(rib);
      }
      target.save(); target.scale(side, 1);
      target.beginPath(); target.moveTo(ribs[0][0].x, ribs[0][0].y);
      for (let k = 1; k <= 8; k++) target.lineTo(ribs[0][k].x, ribs[0][k].y);
      for (let j = 1; j <= 12; j++) target.lineTo(ribs[j][8].x, ribs[j][8].y);
      for (let k = 7; k >= 0; k--) target.lineTo(ribs[12][k].x, ribs[12][k].y);
      target.closePath();
      target.fillStyle = gradient(target, 110, -96, 264, 94, [[0, '#9ebad72b'], [.2, '#e4f3ff60'], [.37, '#91b1cf1e'], [.57, '#d4e8f73c'], [.78, '#f4faff53'], [1, '#829fbf2c']]);
      target.fill(); target.clip();
      target.fillStyle = gradient(target, 110, 0, 260, 0, [[0, '#0d1b3070'], [.12, '#17283d25'], [.45, '#a5c8ff08'], [.88, '#ffffff33'], [1, '#c6dff50a']]);
      target.fillRect(108, -180, 192, 360);
      // Alternating transparent planes catch light along the gathered folds.
      for (let j = 0; j < 12; j++) {
        target.beginPath(); target.moveTo(ribs[j][0].x, ribs[j][0].y);
        for (let k = 1; k <= 8; k++) target.lineTo(ribs[j][k].x, ribs[j][k].y);
        for (let k = 8; k >= 0; k--) target.lineTo(ribs[j + 1][k].x, ribs[j + 1][k].y);
        target.closePath();
        target.fillStyle = gradient(target, 115, 0, 270, 0, [[0, '#ffffff00'], [.4, j % 2 ? '#15213128' : '#edf6ff25'], [1, '#ffffff00']]);
        target.fill();
      }
      for (const j of [2, 4, 7, 10]) {
        const rib = ribs[j];
        target.beginPath(); target.moveTo(rib[0].x, rib[0].y);
        for (let k = 0; k < 8; k++) {
          target.quadraticCurveTo(rib[k].x, rib[k].y, (rib[k].x + rib[k + 1].x) / 2, (rib[k].y + rib[k + 1].y) / 2);
        }
        target.lineTo(rib[8].x, rib[8].y);
        target.strokeStyle = `rgba(241,249,255,${.075 + .12 * Math.abs(Math.sin(j * .74 + phase * .5))})`;
        target.lineWidth = j === 4 || j === 10 ? 2.2 : 1.2;
        if (j === 4) { target.shadowColor = '#e8f5ff78'; target.shadowBlur = 8; }
        target.stroke(); target.shadowBlur = 0;
      }
      target.beginPath(); target.moveTo(ribs[0][8].x, ribs[0][8].y);
      for (let j = 1; j <= 12; j++) target.lineTo(ribs[j][8].x, ribs[j][8].y);
      target.strokeStyle = '#f0f8ff55'; target.lineWidth = 1; target.stroke();
      target.restore();
    }

    function plasticKnot(side, untwist, target) {
      const release = ease(.45, 1, untwist);
      if (release === 1) return;
      target.save(); target.scale(side, 1);
      target.globalAlpha *= 1 - release;
      target.translate(128, 0);
      target.beginPath(); target.moveTo(-13, -13);
      target.bezierCurveTo(-3, -22, 11, -19, 17, -10);
      target.bezierCurveTo(10, -3, 11, 6, 17, 12);
      target.bezierCurveTo(5, 21, -5, 18, -13, 12);
      target.quadraticCurveTo(-5, 0, -13, -13); target.closePath();
      target.fillStyle = gradient(target, -13, -18, 17, 18, [[0, '#c5d6e98c'], [.3, '#425368dd'], [.5, '#e3eeffb0'], [1, '#5d7498dd']]);
      target.fill(); target.strokeStyle = '#e5efff90'; target.lineWidth = .8; target.stroke();
      for (let i = -1; i <= 1; i++) {
        const shift = i * 7;
        target.beginPath(); target.moveTo(-11, shift - 7);
        target.bezierCurveTo(-4, shift - 3, 4, shift + 8, 13, shift + 5);
        target.strokeStyle = '#07101b95'; target.lineWidth = 3; target.stroke();
        target.strokeStyle = '#eef6ffc0'; target.lineWidth = 1; target.stroke();
      }
      target.restore();
    }

    function plasticTexture(target, back = false) {
      target.save(); plasticSilhouette(1, target); target.fillStyle = color; target.fill(); target.clip();
      hintColors(target);
      if (packHints?.some(h => h.textured)) {
        // Pearlescent heat-sealed seams across the top and bottom cellophane indicate a special finish in the pack.
        for (const [seamY, bend] of [[-64, -1], [64, 1]]) {
          target.save();
          const fold = () => {
            target.beginPath(); target.moveTo(-96, seamY);
            target.bezierCurveTo(-32, seamY + bend * 8, 32, seamY - bend * 6, 96, seamY + bend * 2);
          };
          fold();
          target.strokeStyle = '#10121760'; target.lineWidth = 5; target.stroke();
          target.strokeStyle = gradient(target, -80 + pointer * 25, 0, 80 + pointer * 25, 0,
            [[0, '#c8e9ed44'], [.28, '#e8d8f2bb'], [.5, '#fff9e8ee'], [.72, '#c8e9edbb'], [1, '#e8d8f244']]);
          target.lineWidth = 2.8; target.stroke();
          target.save(); target.translate(0, -1); fold();
          target.strokeStyle = '#ffffff85'; target.lineWidth = .7; target.stroke();
          target.restore();
          target.strokeStyle = '#ffffff55'; target.lineWidth = .75;
          for (let cx = -88; cx <= 88; cx += 8) {
            const tNorm = (cx + 96) / 192;
            const cy = seamY + (bend * 8 * (1 - tNorm) - bend * 6 * tNorm) * (1 - Math.abs(tNorm - .5) * 1.8);
            target.beginPath(); target.moveTo(cx, cy - 3); target.lineTo(cx + .5, cy + 3);
            target.stroke();
          }
          target.restore();
        }
      }
      for (const c of plasticCreases) {
        target.beginPath(); target.moveTo(c.x - 5, c.y);
        target.lineTo(c.x + c.dx * .55, c.y + c.dy * .38); target.lineTo(c.x + c.dx, c.y + c.dy);
        target.lineTo(c.x + c.dx * .55 + 8, c.y + c.dy * .38); target.closePath();
        target.fillStyle = gradient(target, c.x - 7, 0, c.x + 12, 0, [[0, '#00000000'], [.4, `rgba(0,0,0,${c.strength * .3})`], [.52, `rgba(255,255,255,${c.strength * .65})`], [1, '#ffffff00']]);
        target.fill();
        target.beginPath(); target.moveTo(c.x, c.y);
        target.lineTo(c.x + c.dx * .55, c.y + c.dy * .38); target.lineTo(c.x + c.dx, c.y + c.dy);
        target.strokeStyle = `rgba(0,0,0,${c.strength * .34})`; target.lineWidth = 1.25; target.stroke();
        target.translate(-.8, -.6); target.strokeStyle = `rgba(255,255,255,${c.strength * .75})`; target.lineWidth = .7; target.stroke(); target.translate(.8, .6);
      }
      const shineX = -70 + pointer * 22;
      target.fillStyle = gradient(target, shineX - 55, -135, shineX + 100, 135, [[0, '#ffffff00'], [.31, '#ffffff00'], [.4, '#ffffff50'], [.43, '#ffffffa0'], [.46, '#ffffff12'], [.57, '#ffffff00'], [.8, '#ffffff22'], [1, '#ffffff00']]);
      target.fillRect(-110, -135, 220, 270);
      if (packCharge) {
        const pwr = chargePower(), pulse = chargePulse(.006, 1.1);
        const core = target.createRadialGradient(pointer * 16, pointerY * 12, 4, 0, 0, 118);
        core.addColorStop(0, `rgba(214, 240, 255, ${(.14 + .38 * pwr * pulse).toFixed(3)})`);
        core.addColorStop(.45, `rgba(0, 102, 255, ${(.12 + .34 * pwr * pulse).toFixed(3)})`);
        core.addColorStop(1, 'rgba(0, 102, 255, 0)');
        target.fillStyle = core;
        target.fillRect(-128, -135, 256, 270);
        for (const [sy, arch] of [[-68, -7], [68, 7]]) {
          const pts = Array.from({ length: 9 }, (_, k) => {
            const u = k / 8, x = -98 + u * 196;
            return { x, y: sy + Math.sin(u * Math.PI) * arch };
          });
          voltSeam(target, pts, pwr * .78, .72);
        }
      }
      if (back) {
        if (packHints && !print) {
          target.save(); target.scale(.86,-1);
          candyFace(target,51,hintHex(0),'dizzy');
          target.restore();
        }
      } else if (print) ink(target);
      else {
        // A narrow printed band leaves the colored cellophane visible above and below.
        target.fillStyle = gradient(target, 0, -29, 0, 29, [[0, '#101217b8'], [.5, '#101217e8'], [1, '#101217b8']]);
        target.fillRect(-112, -29, 224, 58);
        if (packCharge) {
          const pwr = chargePower();
          for (const y of [-29, 29]) voltSeam(target, [{ x: -108, y }, { x: 108, y }], pwr * .85, .62);
        }
        target.strokeStyle = '#ffffff40'; target.lineWidth = .6;
        for (const y of [-29, 29]) {
          target.beginPath(); target.moveTo(-110, y); target.lineTo(110, y); target.stroke();
        }
        if (ububallLogo.complete && ububallLogo.naturalWidth) target.drawImage(ububallLogo, -78, -25.56, 156, 51.12);
      }
      // Continuous reflections sit over the ink as well as the film.
      target.fillStyle = gradient(target, shineX - 40, -135, shineX + 80, 135, [[0, '#ffffff00'], [.42, '#ffffff00'], [.46, '#ffffff38'], [.49, '#ffffff08'], [1, '#ffffff00']]);
      target.fillRect(-110, -135, 220, 270);
      target.fillStyle = grainPattern; target.fillRect(-128, -135, 256, 270);
      target.restore();
    }

    function plasticCenter(flat, target) {
      // Project the print onto the rounded body; only the flaps unwind.
      ensurePlasticPrint();
      const turns = (game?.turn || 0) * 2;
      const roll = (mix(turns, Math.round(turns), ease(.49, .61, progress)) % 1) * 540;
      // One hemisphere per panel. Mirror the underlying film at the joins,
      // keeping the wordmark and the face on opposite sides of the candy.
      plasticPrintCtx.setTransform(2,0,0,2,220,270);
      plasticTexture(plasticPrintCtx);
      if (roll || pointerY) {
        plasticPrintCtx.setTransform(2,0,0,-2,220,810);
        plasticTexture(plasticPrintCtx,true);
      }
      // Roll by arc length. The lettering foreshortens at the top and
      // bottom, then opens back into the original print as the film flattens.
      for (let i=0;i<540;i++) {
        const lat=Math.asin((i+.5)/270-1);
        const surface=mix(lat*270/Math.PI,(i+.5)/2-135,flat)+pointerY*7*Math.cos(lat)*(1-flat);
        const row=(surface+135-roll+540)%540;
        plasticRollCtx.drawImage(plasticPrint,0,Math.max(0,Math.min(1079,row*2-.5)),440,1,0,i,440,1);
      }
      target.save(); plasticSilhouette(flat, target); target.clip();
      target.fillStyle = color; target.fillRect(-130, -135, 260, 270);
      // The shoulder columns describe smaller circles. Project the band,
      // foil and logo together so their curves never slide apart.
      for (let i=0;i<512;i++) {
        const radius=mix(plasticRadii[i],135,flat);
        const shift=pointer*12*(1-flat)*plasticRadii[i]/112;
        const source=Math.max(0,Math.min(439,i*440/512-shift));
        target.drawImage(plasticRoll,source,0,440/512,540,i/2-128,-radius,.5,2*radius);
      }
      target.globalAlpha *= 1 - flat * .8;
      target.fillStyle = gradient(target, 0, -112, 0, 112, [[0, '#000000a0'], [.16, '#ffffff35'], [.35, '#ffffff12'], [.58, '#00000008'], [.83, '#00000060'], [1, '#000000cc']]);
      target.fillRect(-130, -135, 260, 270);
      target.fillStyle = gradient(target, -128, 0, 128, 0, [[0, '#00000085'], [.18, '#00000020'], [.4, '#ffffff18'], [.68, '#ffffff00'], [.86, '#00000030'], [1, '#00000085']]);
      target.fillRect(-130, -135, 260, 270);
      const glow = target.createRadialGradient(-28 + pointer * 24, -46 + pointerY * 22, 2, -20, -28, 100);
      glow.addColorStop(0, '#ffffff48'); glow.addColorStop(.45, '#ffffff12'); glow.addColorStop(1, '#ffffff00');
      target.fillStyle = glow; target.fillRect(-130, -135, 260, 270);
      // Gathered folds cross the colored shoulders into the clear necks.
      for (const side of [-1, 1]) {
        target.save(); target.scale(side, 1);
        target.fillStyle = gradient(target, 92, 0, 130, 0, [[0, '#dcefff00'], [1, '#dcefff60']]);
        target.fillRect(92, -80, 40, 160);
        for (let i = -2; i <= 2; i++) {
          target.beginPath(); target.moveTo(88, i * 18);
          target.quadraticCurveTo(107, i * 8, 130, i * 4);
          target.strokeStyle = i % 2 ? '#ffffff50' : '#00000030'; target.lineWidth = 1; target.stroke();
        }
        target.restore();
      }
      target.restore();
    }

    function renderPlastic(t) {
      ensureSheet();
      const untwist = game?.p ?? ease(.03, .49, t), flat = ease(currentType.separationStart, .65, t), peel = ease(.59, .94, t);
      sheetCtx.resetTransform(); sheetCtx.clearRect(0, 0, sheet.width, sheet.height);
      sheetCtx.setTransform(2, 0, 0, 2, 600, 360);
      sheetCtx.save();
      for (const side of [-1, 1]) plasticFilm(side, flat, untwist, sheetCtx);
      if (packCharge && flat < .95) {
        const pwr = chargePower() * (1 - flat * .85) * (1 + .48 * Math.sin(Math.PI * untwist));
        for (const side of [-1, 1]) {
          voltSeam(sheetCtx, [{ x: side * 116, y: 0 }, { x: side * (134 + 36 * pwr), y: 0 }], pwr, .85);
        }
      }
      plasticCenter(flat, sheetCtx);
      edgeCharge(sheetCtx, -84, -68, 84, -68);
      edgeCharge(sheetCtx, 84, 68, -84, 68, 1);
      sheetCtx.restore();
      plasticKnot(-1, untwist, sheetCtx); plasticKnot(1, untwist, sheetCtx);

      ctx.save(); ctx.globalAlpha = 1 - ease(.86, .96, t);
      ctx.rotate(-.09);
      if (!peel) {
        ctx.drawImage(sheet, -300, -180, 600, 360); ctx.restore(); return;
      }
      const fold = mix(-180, 235, peel), radius = 24;
      const foldedY = y => {
        if (y >= fold) return y;
        const distance = fold - y, arc = Math.min(distance / radius, Math.PI);
        return fold - radius * Math.sin(arc) + Math.max(0, distance - Math.PI * radius) * .28;
      };
      for (let y = 179; y >= -180; y--) {
        const top = foldedY(y), bottom = foldedY(y + 1);
        ctx.save(); ctx.translate(0, top); ctx.scale(1, bottom < top ? -1 : 1);
        ctx.drawImage(sheet, 0, (y + 180) * 2, 1200, 2, -300, 0, 600, Math.abs(bottom - top) + .7);
        ctx.restore();
      }
      ctx.restore();
    }

    // --- Crinkly Reflective Circular Foil Wrapper ---
    let foilCreases = [], foilTear = [], foilShards = [], foilRimPoints = [];
    function setupFoil() {
      const rolls = crypto.getRandomValues(new Uint16Array(600));
      let idx = 0;
      const r = () => rolls[idx++ % rolls.length] / 65535;

      // Circular gathered foil rim with organic crumple matching 110px candy radius
      foilRimPoints = [];
      const rimSegments = 36;
      for (let i = 0; i < rimSegments; i++) {
        const theta = (i / rimSegments) * Math.PI * 2;
        const radius = 112 + Math.sin(theta * 3 + .4) * 2 + (r() - 0.5) * 3;
        foilRimPoints.push({
          theta,
          x: Math.cos(theta) * radius,
          y: Math.sin(theta) * radius * 1.06
        });
      }

      foilCreases = [];
      // Micro-crinkles pressed across the circular face
      for (let i = 0; i < 32; i++) {
        const angle = r() * Math.PI * 2;
        const dist = Math.sqrt(r()) * 96;
        const cx = Math.cos(angle) * dist;
        const cy = Math.sin(angle) * dist;
        const creaseAngle = r() * Math.PI * 2;
        const len = 8 + r() * 23;
        foilCreases.push({
          x: cx, y: cy,
          dx: Math.cos(creaseAngle) * len,
          dy: Math.sin(creaseAngle) * len,
          normal: creaseAngle + Math.PI / 2,
          strength: 0.08 + r() * 0.22,
          facet: (r() - 0.5) * 10
        });
      }

      // Radial creases gathered from the perimeter into the candy body
      for (let i = 0; i < 28; i++) {
        const theta = (i / 28) * Math.PI * 2 + (r() - 0.5) * 0.2;
        const rOuter = 114;
        const rInner = 87 + r() * 20;
        const x1 = Math.cos(theta) * rOuter, y1 = Math.sin(theta) * rOuter;
        const x2 = Math.cos(theta) * rInner, y2 = Math.sin(theta) * rInner;
        foilCreases.push({
          x: x1, y: y1,
          dx: x2 - x1, dy: y2 - y1,
          normal: theta + Math.PI / 2,
          strength: 0.12 + r() * 0.22,
          facet: (r() - 0.5) * 8
        });
      }

      // Jagged tear path across the circular candy
      foilTear = [];
      const segments = 16;
      for (let i = 0; i <= segments; i++) {
        const tx = -135 + (270 / segments) * i;
        const wave = Math.sin((i / segments) * Math.PI) * 12 - 6;
        const jagged = (r() - 0.5) * 20;
        foilTear.push({ x: tx, y: wave + jagged });
      }

      // Detached flying foil shards along the rip
      foilShards = Array.from({ length: 6 }, (_, i) => ({
        x: (i - 2.5) * 40 + (r() - 0.5) * 22,
        y: (r() - 0.5) * 20,
        vx: (r() - 0.5) * 130,
        vy: (i % 2 === 0 ? -1 : 1) * (70 + r() * 95),
        rot: (r() - 0.5) * 8,
        size: 7 + r() * 11
      }));
    }

    function foilContour(target) {
      target.beginPath();
      if (!foilRimPoints.length) { target.arc(0, 0, 114, 0, Math.PI * 2); return; }
      const last = foilRimPoints[foilRimPoints.length - 1], first = foilRimPoints[0];
      target.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
      for (let i = 0; i < foilRimPoints.length; i++) {
        const p = foilRimPoints[i], next = foilRimPoints[(i + 1) % foilRimPoints.length];
        target.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
      }
      target.closePath();
    }

    function drawCurledFoilEdge(target, points, dir, rip) {
      const curl = Math.min(22, rip * 28);
      if (curl < 0.5) return;
      const offsetPoints = [];
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const prev = points[Math.max(0, i - 1)];
        const next = points[Math.min(points.length - 1, i + 1)];
        const dx = next.x - prev.x, dy = next.y - prev.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = (-dy / len) * dir * curl;
        const ny = (dx / len) * dir * curl;
        offsetPoints.push({ x: p.x + nx, y: p.y + ny });
      }
      target.beginPath();
      target.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) target.lineTo(points[i].x, points[i].y);
      for (let i = offsetPoints.length - 1; i >= 0; i--) target.lineTo(offsetPoints[i].x, offsetPoints[i].y);
      target.closePath();
      const grad = gradient(target, 0, -curl, 0, curl, [
        [0, '#ffffff'],
        [0.2, '#eef4fa'],
        [0.45, '#94a3b8'],
        [0.75, '#475569'],
        [0.9, '#cbd5e1'],
        [1, '#ffffff']
      ]);
      target.fillStyle = grad;
      target.fill();
      target.beginPath();
      target.moveTo(offsetPoints[0].x, offsetPoints[0].y);
      for (let i = 1; i < offsetPoints.length; i++) target.lineTo(offsetPoints[i].x, offsetPoints[i].y);
      target.strokeStyle = '#ffffffee';
      target.lineWidth = 1.3;
      target.stroke();
    }

    function renderFoilSheet() {
      ensureSheet();
      sheetCtx.resetTransform(); sheetCtx.clearRect(0, 0, sheet.width, sheet.height);
      sheetCtx.setTransform(2, 0, 0, 2, 600, 360);

      sheetCtx.save();
      foilContour(sheetCtx);
      sheetCtx.fillStyle = color; sheetCtx.fill(); sheetCtx.clip();
      hintColors(sheetCtx);
      ink(sheetCtx);

      // 3D Spherical Volume Shading across circular candy
      const lx = -36 + pointer * 30, ly = -45 + pointerY * 28;
      const spherical = sheetCtx.createRadialGradient(lx, ly, 6, 4, 8, 132);
      spherical.addColorStop(0, packHints ? '#ffffff88' : tint(color, .72));
      spherical.addColorStop(0.25, packHints ? '#ffffff33' : tint(color, 0.38));
      spherical.addColorStop(0.48, packHints ? '#ffffff00' : color);
      spherical.addColorStop(0.78, packHints ? '#00000060' : tint(color, -0.38));
      spherical.addColorStop(1, packHints ? '#000000bb' : tint(color, -0.76));
      sheetCtx.fillStyle = spherical; sheetCtx.fillRect(-135, -135, 270, 270);

      // Crimped / gathered foil flutes around circular rim
      for (const pt of foilRimPoints) {
        const reach = .92 + .035 * Math.sin(pt.theta * 7);
        const innerX = pt.x * reach, innerY = pt.y * reach;
        // Small alternating facets make the gathered edge read as folded metal.
        sheetCtx.beginPath(); sheetCtx.moveTo(pt.x, pt.y);
        sheetCtx.lineTo(innerX, innerY);
        sheetCtx.lineTo(pt.x - Math.sin(pt.theta) * 4, pt.y + Math.cos(pt.theta) * 4);
        sheetCtx.closePath();
        sheetCtx.fillStyle = Math.cos(pt.theta + .8) < 0 ? '#ffffff28' : '#00000028';
        sheetCtx.fill();
        sheetCtx.beginPath(); sheetCtx.moveTo(pt.x, pt.y); sheetCtx.lineTo(innerX, innerY);
        sheetCtx.strokeStyle = 'rgba(0,0,0,0.20)'; sheetCtx.lineWidth = 1.2; sheetCtx.stroke();
        sheetCtx.beginPath(); sheetCtx.moveTo(pt.x + 1.2, pt.y + 0.8); sheetCtx.lineTo(innerX + 1.2, innerY + 0.8);
        sheetCtx.strokeStyle = 'rgba(255,255,255,0.20)'; sheetCtx.lineWidth = .7; sheetCtx.stroke();
      }

      // 3D Crinkles & Creases pressed against the circular candy
      for (const c of foilCreases) {
        const lightAngle = Math.atan2(ly - c.y, lx - c.x);
        const dot = Math.cos(c.normal - lightAngle);
        const glint = Math.max(0, dot), shade = Math.max(0, -dot);

        sheetCtx.beginPath();
        sheetCtx.moveTo(c.x, c.y);
        sheetCtx.lineTo(c.x + c.dx, c.y + c.dy);
        sheetCtx.lineTo(c.x + c.dx * 0.5 + Math.cos(c.normal) * c.facet, c.y + c.dy * 0.5 + Math.sin(c.normal) * c.facet);
        sheetCtx.closePath();
        sheetCtx.fillStyle = `rgba(${glint > shade ? '255,255,255' : '0,0,0'}, ${c.strength * Math.max(glint, shade) * 0.38})`;
        sheetCtx.fill();

        sheetCtx.beginPath(); sheetCtx.moveTo(c.x, c.y);
        sheetCtx.quadraticCurveTo(c.x + c.dx * .5 + Math.cos(c.normal) * c.facet, c.y + c.dy * .5 + Math.sin(c.normal) * c.facet, c.x + c.dx, c.y + c.dy);
        sheetCtx.strokeStyle = `rgba(0,0,0, ${c.strength * (0.35 + 0.55 * shade)})`; sheetCtx.lineWidth = 1.4; sheetCtx.stroke();
        sheetCtx.beginPath(); sheetCtx.moveTo(c.x - 0.7, c.y - 0.5);
        sheetCtx.quadraticCurveTo(c.x + c.dx * .5 + Math.cos(c.normal) * c.facet - .7, c.y + c.dy * .5 + Math.sin(c.normal) * c.facet - .5, c.x + c.dx - .7, c.y + c.dy - .5);
        sheetCtx.strokeStyle = `rgba(255,255,255, ${c.strength * (0.3 + 0.75 * glint)})`; sheetCtx.lineWidth = 0.95; sheetCtx.stroke();
      }

      // Sweeping anisotropic metallic reflection
      const shineX = -40 + pointer * 65;
      sheetCtx.fillStyle = gradient(sheetCtx, shineX - 70, -110, shineX + 90, 110, [
        [0, 'rgba(255,255,255,0)'],
        [0.32, 'rgba(255,255,255,0)'],
        [0.40, 'rgba(255,255,255,0.3)'],
        [0.44, 'rgba(255,255,255,0.48)'],
        [0.48, 'rgba(255,255,255,0.18)'],
        [0.60, 'rgba(255,255,255,0)'],
        [0.76, 'rgba(255,255,255,0.22)'],
        [1, 'rgba(255,255,255,0)']
      ]);
      sheetCtx.fillRect(-135, -135, 270, 270);

      // Tint the SVG alpha mask to the foil: offset light and shade form a relief,
      // while the face picks up the same directional metallic reflection.
      if (!print && mark.complete && mark.naturalWidth) {
        ensureEmboss();
        sheetCtx.save();
        sheetCtx.translate(pointer * 9, pointerY * 8 - 3);
        sheetCtx.scale(.88, .88);
        embossCtx.clearRect(0, 0, 320, 320);
        embossCtx.drawImage(mark, 0, 0, 320, 320);
        embossCtx.globalCompositeOperation = 'source-in';
        embossCtx.fillStyle = tint(color, -.65); embossCtx.fillRect(0, 0, 320, 320);
        sheetCtx.drawImage(emboss, -67 + 1.5, -67 + 1.8, 134, 134);
        embossCtx.fillStyle = tint(color, .8); embossCtx.fillRect(0, 0, 320, 320);
        sheetCtx.drawImage(emboss, -67 - 1, -67 - 1.2, 134, 134);
        embossCtx.fillStyle = gradient(embossCtx, 0, 0, 320, 320, [[0, tint(color, .48)], [.35, tint(color, .12)], [.52, tint(color, .45)], [.6, color], [1, tint(color, -.3)]]);
        embossCtx.fillRect(0, 0, 320, 320);
        sheetCtx.drawImage(emboss, -67, -67, 134, 134);
        embossCtx.globalCompositeOperation = 'source-over';
        sheetCtx.restore();
      }

      sheetCtx.fillStyle = grainPattern; sheetCtx.fillRect(-135, -135, 270, 270);
      if (packHints?.some(h => h.textured)) {
        // An impressed mint seal stamped into the foil indicates a special finish in the pack.
        sheetCtx.save();
        sheetCtx.translate(pointer * 4, 80 + pointerY * 4);
        for (const [offset, stroke] of [[1.1, '#101217a0'], [-0.8, '#ffffffc0']]) {
          sheetCtx.beginPath(); sheetCtx.ellipse(offset, offset, 14, 9, 0, 0, Math.PI * 2);
          sheetCtx.strokeStyle = stroke; sheetCtx.lineWidth = 1.3; sheetCtx.stroke();
        }
        sheetCtx.beginPath(); sheetCtx.ellipse(0, 0, 11, 6.8, 0, 0, Math.PI * 2);
        sheetCtx.strokeStyle = '#ffffff60'; sheetCtx.lineWidth = .7; sheetCtx.stroke();
        sheetCtx.strokeStyle = '#ffffffaa'; sheetCtx.lineWidth = .9;
        for (let j = -2; j <= 2; j++) {
          sheetCtx.beginPath();
          sheetCtx.moveTo(j * 3.5 - 1, -3);
          sheetCtx.lineTo(j * 3.5 + 1, 3);
          sheetCtx.stroke();
        }
        sheetCtx.restore();
      }

      if (packCharge && foilTear.length > 2) {
        const pwr = chargePower();
        // Hairline Volt fracture grows from the center of the tear path outward across Stages 1-5.
        const mid = (foilTear.length - 1) / 2;
        const halfSpan = 1.6 + packCharge * ((mid - 1.2) / 5);
        const sub = foilTear.filter((_, i) => Math.abs(i - mid) <= halfSpan);
        if (sub.length >= 2) {
          edgeCharge(sheetCtx, sub[0].x, sub[0].y, sub.at(-1).x, sub.at(-1).y);
          voltSeam(sheetCtx, sub, pwr, .78 + .26 * pwr);
          if (packCharge >= 3) {
            for (let i = 1; i < sub.length - 1; i += 2) {
              const p = sub[i], dir = i % 4 === 1 ? -1 : 1;
              const len = (7 + 14 * pwr) * (.6 + .4 * Math.abs(Math.sin(i * 2.1)));
              voltSeam(sheetCtx, [p, { x: p.x + (i % 3 - 1) * 5, y: p.y + dir * len }], pwr * .72, .52);
            }
          }
        }
        // Pinpoints of Volt light escaping between gathered perimeter flutes.
        const step = Math.max(2, 7 - packCharge);
        for (let i = 0; i < foilRimPoints.length; i += step) {
          const pt = foilRimPoints[i];
          voltSeam(sheetCtx, [{ x: pt.x * .90, y: pt.y * .90 }, { x: pt.x * .99, y: pt.y * .99 }], pwr * .75, .55);
        }
      }

      if (game) damageFoil(sheetCtx);
      sheetCtx.restore();
    }

    function foilLayer(size) {
      const layer=document.createElement('canvas');
      layer.width=layer.height=size;
      const c=layer.getContext('2d');
      c.setTransform(2,0,0,2,size/2,size/2);
      return c;
    }
    function dentStamp() {
      const c=foilLayer(128);
      const shadow=c.createRadialGradient(0,0,0,0,0,26);
      shadow.addColorStop(0,'#110b1c9c'); shadow.addColorStop(.68,'#2116224d'); shadow.addColorStop(1,'#24111b00');
      c.fillStyle=shadow; c.fillRect(-26,-26,52,52);
      const rim = gradient(c,-10,-16,10,16,[[0,'#14091a8f'],[.56,'#1b102511'],[1,'#fff9']]);
      for (let i=0;i<13;i++) {
        const a=i*2*Math.PI/13, b=(i+1)*2*Math.PI/13;
        const r=13+3*Math.sin(i*5), s=13+3*Math.sin((i+1)*5);
        const x=Math.cos(a)*r, y=Math.sin(a)*r, u=Math.cos(b)*s, v=Math.sin(b)*s;
        c.beginPath(); c.moveTo(0,0); c.lineTo(x,y); c.lineTo(u,v);
        c.fillStyle=rim; c.fill();
        c.beginPath(); c.moveTo(x,y); c.lineTo(x*1.86+2,y*1.86); c.lineTo(u,v);
        c.fillStyle=i%2 ? '#ffffff33' : '#1a0d2938'; c.fill();
      }
      return c.canvas;
    }

    // Keep an alpha cutout and its two silver edges at the sheet's own scale.
    // Only the live stroke needs rebuilding as the finger moves.
    function damageFoil(c) {
      for (const d of game.dents) {
        const stamp=game.dentStamp ||= dentStamp();
        c.save(); c.translate(d.x,d.y); c.rotate(d.angle);
        const size=32*Math.sqrt(reduced.matches ? d.depth : Math.max(.05,d.value));
        c.drawImage(stamp,-size,-size,2*size,2*size);
        c.restore();
      }
      if (game.pendingTears.length) {
        const cuts=game.cuts ||= {mask:foilLayer(512), silver:foilLayer(512), sparks:[], cells:new Set(), shards:foilShards.slice()};
        for (const path of game.pendingTears) {
          drawTear(cuts.silver,path,cuts.mask);
          // Keep the electricity moving along recent cuts. Older cuts stay in the sheet.
          cuts.sparks.push(path.slice(-12));
          if (cuts.sparks.length>12) cuts.sparks.shift();
          // Each fresh patch of torn foil releases a flake when the wrapper flies off.
          for (const {x,y} of path) {
            if (Math.hypot(x,y/1.06)>110) continue;
            const cell=Math.floor(x/20)+16*Math.floor(y/20);
            if (cuts.cells.has(cell)) continue;
            cuts.cells.add(cell);
            cuts.shards.push({x,y,vx:x*.8+(Math.random()-.5)*80,vy:Math.sign(y || 1)*(65+Math.random()*90),
              rot:Math.random()*8-4,size:3+Math.random()*5});
          }
        }
        game.pendingTears.length=0;
      }
      if (game.cuts) {
        const {mask,silver,sparks}=game.cuts;
        c.save(); c.globalCompositeOperation='destination-out';
        c.drawImage(mask.canvas,-128,-128,256,256); c.restore();
        c.drawImage(silver.canvas,-128,-128,256,256);
        if (packCharge) for (const path of sparks) voltSeam(c,path,chargePower(),.72);
      }
      const active=game.drag?.rip;
      if (active?.length>1) {
        drawTear(c,active);
        if (packCharge) voltSeam(c,active.slice(-12),chargePower(),.72);
      }
    }
    function drawTear(c,path,mask) {
      c.save(); c.lineJoin='round'; c.lineCap='round';
      // Two uneven silver lips, narrowing to a point at the end of the stroke.
      function lip(i,side) {
        const p=path[i], a=path[i-1] || p, b=path[i+1] || p;
        const length=Math.hypot(b.x-a.x,b.y-a.y) || 1;
        const width=(4+Math.sin(i*7.6+side)*2+Math.cos(i*3.2)*1.8)*Math.min(1,(path.length-1-i)*.55);
        return {x:p.x+(b.y-a.y)/length*side*width, y:p.y-(b.x-a.x)/length*side*width};
      }
      const hole=new Path2D();
      for (let i=0;i<path.length;i++) { const p=lip(i,1); hole.lineTo(p.x,p.y); }
      for (let i=path.length-1;i>=0;i--) { const p=lip(i,-1); hole.lineTo(p.x,p.y); }
      hole.closePath();
      mask?.fill(hole);
      c.save(); c.globalCompositeOperation='destination-out'; c.fill(hole); c.restore();
      c.fillStyle='#0f0a1480'; c.fill(hole);
      for (const side of [-1,1]) {
        for (let i=1;i<path.length;i++) {
          const p=lip(i-1,side), q=lip(i,side), center=path[i-1];
          const k=1.3+Math.abs(Math.sin(41*i+side))*1.6;
          const x=mix(center.x,p.x,k), y=mix(center.y,p.y,k);
          c.beginPath(); c.moveTo(p.x,p.y); c.lineTo(q.x,q.y); c.lineTo(x,y);
          c.fillStyle=gradient(c,p.x,p.y,x,y,[[0,'#e4e7f1'],[.42,side>0?'#fff':'#8d8196'],[1,'#28243f33']]);
          c.fill();
          c.beginPath(); c.moveTo(p.x,p.y); c.lineTo(q.x,q.y);
          c.strokeStyle=side<0 ? '#fff' : '#504c63'; c.lineWidth=1.45; c.stroke();
        }
      }
      c.restore();
    }
    function renderFoil(t) {
      const rip = ease(currentType.separationStart, 0.65, t);
      renderFoilSheet();
      if (game && !reduced.matches) {
        const press = Math.sin(Math.PI * clamp((paintClock - game.hit) / 165));
        ctx.translate(0, 3 * press);
        ctx.scale(1 + .012 * press, 1 - .045 * press);
      }

      // Ambient drop shadow ONLY when unopened (never casts on top of revealed ubus)
      if (!rip) {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(-pointer * 8, 123 - pointerY * 3, 78, 9, 0, 0, Math.PI * 2);
        ctx.shadowColor = '#00000070'; ctx.shadowBlur = 14;
        ctx.fillStyle = '#00000024';
        ctx.fill();
        ctx.restore();
        // A soft lower shoulder stays behind the domed face as it tilts.
        ctx.save(); ctx.translate(-pointer * 6, 5 - pointerY * 5); ctx.scale(.99, .99);
        foilContour(ctx);
        ctx.fillStyle = gradient(ctx, -90, -100, 90, 120, [[0, tint(color, -.32)], [1, tint(color, -.78)]]);
        ctx.fill(); ctx.restore();
        ctx.drawImage(sheet, -300, -180, 600, 360);
        return;
      }

      // Foil rips away in 3D: separating top and bottom flaps
      const openY = rip * 165, openX = rip * 24, rot = rip * 0.22;
      const fade = 1 - ease(0.80, 0.95, t);

      // Upper torn flap: curls up and peels away
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(-openX, -openY);
      ctx.rotate(-rot);
      ctx.scale(1 - rip * 0.08, 1 - rip * 0.16);
      ctx.beginPath();
      ctx.moveTo(-300, -180);
      ctx.lineTo(300, -180);
      ctx.lineTo(300, foilTear[foilTear.length - 1].y);
      for (let i = foilTear.length - 1; i >= 0; i--) ctx.lineTo(foilTear[i].x, foilTear[i].y);
      ctx.lineTo(-300, foilTear[0].y);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(sheet, -300, -180, 600, 360);
      foilContour(ctx); ctx.clip();
      drawCurledFoilEdge(ctx, foilTear, -1, rip);
      ctx.restore();

      // Lower torn flap: curls down and peels away
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(openX, openY);
      ctx.rotate(rot * 0.85);
      ctx.scale(1 - rip * 0.06, 1 - rip * 0.14);
      ctx.beginPath();
      ctx.moveTo(-300, 180);
      ctx.lineTo(300, 180);
      ctx.lineTo(300, foilTear[foilTear.length - 1].y);
      for (let i = foilTear.length - 1; i >= 0; i--) ctx.lineTo(foilTear[i].x, foilTear[i].y);
      ctx.lineTo(-300, foilTear[0].y);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(sheet, -300, -180, 600, 360);
      foilContour(ctx); ctx.clip();
      drawCurledFoilEdge(ctx, foilTear, 1, rip);
      ctx.restore();

      // Flying detached foil shards
      if (rip > 0.08) {
        ctx.save();
        ctx.globalAlpha = fade;
        for (const s of game?.cuts?.shards || foilShards) {
          const sz = s.size || 8;
          const sx = s.x + s.vx * rip;
          const sy = s.y + s.vy * rip;
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(s.rot * rip * 3);
          ctx.beginPath();
          ctx.moveTo(-sz, -sz * 0.4);
          ctx.lineTo(sz * 0.8, -sz * 0.7);
          ctx.lineTo(sz * 0.3, sz * 0.8);
          ctx.closePath();
          ctx.fillStyle = gradient(ctx, -sz, -sz, sz, sz, [[0, '#ffffff'], [0.4, '#c8d7e6'], [0.8, color], [1, '#485869']]);
          ctx.fill();
          ctx.strokeStyle = '#ffffff99';
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
      }
    }

    // --- Starter pack: a horizontal foil trading-card pack, crimped at both ends ---
    const STARTER_W = 262, STARTER_H = 132, STARTER_CRIMP = 24;
    let starterLabel = '';
    function starterShape(target,piece) {
      // Cut only up to the last free link. Ahead of that the top and
      // bottom are still one sheet, with no hairline through the ink.
      const strip=piece==='strip';
      const partial=piece==='body' && game && !game.ready;
      const anchor=partial && game.rope[Math.ceil(game.p*(game.rope.length-1))];
      const lo=partial && game.fromRight ? Math.max(-256,anchor.x) : -256;
      const hi=partial && !game.fromRight ? Math.min(256,anchor.x) : 256;
      const seam=new Path2D();
      if (piece) {
        // The foil splits straight between the second notch on each side.
        // Only the loose strip bends as it is pulled away.
        seam.moveTo(lo,-96);
        seam.lineTo(hi,-96);
      }
      const path=new Path2D(seam);
      function hem(side,from,to) {
        for (let i=from;;i+=Math.sign(to-from)) {
          path.lineTo(side*(STARTER_W-6*(i%2)), -STARTER_H+i*12);
          if (i===to) break;
        }
      }
      if (hi<256) path.lineTo(hi,-132);
      hem(1,piece && hi===256 ? 3 : 0,strip ? 0 : 22);
      hem(-1,strip ? 0 : 22,piece && lo===-256 ? 3 : 0);
      if (lo>-256) path.lineTo(lo,-132);
      path.closePath(); target.clip(path);
      return seam;
    }
    function bonusInk(c) {
      // Dye the foil, including the seals. The light and grain go over
      // the ink and wordmark together, in the same print coordinates.
      c.save();
      c.transform(1,-.055,0,1,0,0);
      c.fillStyle=gradient(c,-242,-70,244,80,[[0,'#090c22f5'],[.4,'#191b38f0'],[.7,'#12172def'],[1,'#070b1df5']]);
      c.fillRect(-266,-72,532,125);
      c.fillStyle='#10132cb0';
      c.fillRect(-266,-77,532,2);
      c.fillRect(-266,56,532,2);
      if (ububallLogo.complete && ububallLogo.naturalWidth) {
        const w=304, h=w*ububallLogo.naturalHeight/ububallLogo.naturalWidth;
        c.drawImage(ububallLogo,-w/2,-10-h/2,w,h);
      }
      c.font='italic 800 29px "Uburoom Sans", sans-serif';
      c.textAlign='center'; c.textBaseline='middle';
      c.letterSpacing='2px';
      const title=starterLabel.toUpperCase();
      c.fillStyle=inkBlack;
      c.fillText(title,1,87,306);
      const end=Math.min(c.measureText(title).width/2,153)+13;
      for (const side of [-1,1]) {
        c.save(); c.scale(side,1);
        c.beginPath(); c.moveTo(end+2,85); c.lineTo(201,88);
        c.lineTo(end,91); c.fill(); c.restore();
      }
      c.restore();
    }
    function starterFace(piece,target=ctx) {
      target.save();
      const seam=starterShape(target,piece);
      const foil=paint => { target.fillStyle=paint; target.fillRect(-262,-132,524,264); };
      foil(gradient(target,-262,-132,262,132,[[0,tint(color,-.35)],[.3,color],[.48,tint(color,.34)],[.6,color],[1,tint(color,-.48)]]));
      if (print) ink(target);
      else {
        // Waiting packs have no hints. Their three actual colors wash into
        // the foil as it tears. Practice starts with five.
        if (packHints || game?.p) {
          target.save(); target.scale(262/135,132/135);
          if (!packHints) target.globalAlpha*=ease(0,.9,game.p);
          hintColors(target,74,94,packHints || candyColors.map(background => ({background})));
          target.restore();
        }
        foil(gradient(target,0,-132,0,132,[[0,'#fffa'],[.13,'#fffbef30'],[.64,'#fff3'],[.87,'#fffbe48a'],[1,'#fff6']]));
        bonusInk(target);
      }
      const shine=pointer*120;
      foil(gradient(target,shine-195,-132,shine+168,132,[[0,'#0002'],[.21,'#fff0'],[.39,'#fff3'],[.42,'#fff1'],
        [.44,'#fff3'],[.59,'#fff0'],[.72,'#0001'],[1,'#fff2']]));
      foil(gradient(target,0,-132,0,132,[[0,'#12091e55'],[.018,'#fff7'],[.052,'#fff0'],[.88,'#0000'],[.97,'#10071c44'],[.99,'#fff4'],[1,'#0005']]));
      for (const side of [-1,1]) {
        target.save(); target.scale(side,1);
        const seal=STARTER_W-STARTER_CRIMP;
        target.fillStyle=gradient(target,seal-14,0,seal+2,0,[[0,'#0000'],[.7,'#10092138'],[.92,'#fff5'],[1,'#0004']]);
        target.fillRect(seal-14,-132,16,264);
        for (let x=seal;x<262;x+=4) {
          target.fillStyle=gradient(target,x,0,x+4,0,[[0,'#10092055'],[.45,'#fff5'],[1,'#fff0']]);
          target.fillRect(x,-132,4,264);
        }
        target.restore();
      }
      foil(grainPattern);
      if (piece && !print) {
        target.strokeStyle=piece==='strip' ? '#50274788' : '#fffde2';
        target.lineWidth=2.6; target.stroke(seam);
      }
      if (!print && !piece) edgeCharge(target,-246,-96,246,-96);
      target.restore();
    }
    function looseStrip(t) {
      if (!t) { drawStrip(ctx); return; }
      // Fade the folded layers as one sheet, including their shared edges.
      if (!game.stripImage) {
        const image=game.stripImage=document.createElement('canvas');
        image.width=1200; image.height=720;
        const c=image.getContext('2d');
        c.setTransform(2,0,0,2,600,360);
        drawStrip(c);
      }
      const away=ease(currentType.separationStart,.48,t);
      ctx.save(); ctx.globalAlpha*=1-away;
      ctx.drawImage(game.stripImage,-300,-180-90*away,600,360); ctx.restore();
    }

    function drawStrip(target) {
      ensureSheet();
      sheetCtx.setTransform(2,0,0,2,600,360);
      sheetCtx.clearRect(-264,-134,528,48);
      starterFace('strip',sheetCtx);
      const dir=game.fromRight ? -1 : 1;
      const length=game.p*524, step=524/(game.rope.length-1);
      const crease=game.ready ? game.crease*step : game.fold.s;
      const points=game.rope.slice(0,Math.ceil(game.p*(game.rope.length-1))+1)
        .map(({x,y},i)=>({x,y,s:Math.min(i*step,length)}));
      // Track the exact crease between links during a slow pull.
      if (!game.ready && !points.some(p=>Math.abs(crease-p.s)<.1)) {
        points.splice(Math.ceil(crease/step),0,game.fold);
      }
      const back=game.fold.back && crease>0 && crease<length;
      const printX=s=>dir*(s-262);
      sheetCtx.save(); starterShape(sheetCtx,'strip');
      if (back) {
        const x=printX(crease);
        sheetCtx.fillStyle=gradient(sheetCtx,x,-132,printX(0),-96,[
          [0,'#25213bb8'],[.026,'#fffde8eb'],[.12,'#a8acb9ad'],[.55,'#eff6ffba'],[.8,'#747784ad'],[1,'#e3ebfaad']]);
        sheetCtx.fillRect(x,-132,-dir*crease,36);
      }
      // Turn the liner over at the fold so the strip stays full width
      // where the two spans run back across one another.
      const edges=points.slice(1).map((p,i)=>{
        const a=points[i], dx=p.x-a.x, dy=p.y-a.y;
        const scale=dir*(back && p.s<=crease+.1 ? -1 : 1)/(Math.hypot(dx,dy)||1);
        return {x:-dy*scale,y:dx*scale};
      });
      const normals=points.map((p,i)=>{
        if (!game.ready && i===points.length-1) return {x:0,y:1};
        const a=edges[i-1]||edges[i], b=edges[i]||a;
        const x=a.x+b.x, y=a.y+b.y, d=Math.hypot(x,y)||1;
        const bend=clamp((1-a.x*b.x-a.y*b.y)*3);
        if (bend>.06) {
          const u=printX(p.s);
          sheetCtx.globalAlpha=bend;
          sheetCtx.fillStyle=gradient(sheetCtx,u-9,0,u+9,0,[[0,'#0000'],[.45,'#20132c80'],[.54,'#ffffede0'],[1,'#fff0']]);
          sheetCtx.fillRect(u-9,-132,18,36);
        }
        return {x:x/d,y:y/d};
      });
      sheetCtx.restore();
      // Draw from the attached end to the fingers so the turned-over
      // part lies on top, whichever crimp the player chose.
      for (let i=points.length-1;i>=1;i--) {
        const left=dir>0 ? i-1 : i, right=left+dir;
        const a=points[left], b=points[right], u=normals[left], v=normals[right];
        const span=Math.abs(b.s-a.s), sx=600+2*printX(a.s);
        if (span<.01) continue;
        for (const lower of [false,true]) {
          const y=lower ? 26 : -20, p=lower ? b : a, n=lower ? v : u;
          const dx=(b.x-a.x+(v.x-u.x)*y)/span, dy=(b.y-a.y+(v.y-u.y)*y)/span;
          target.save();
          target.transform(dx,dy,n.x,n.y,p.x,p.y);
          if (lower) target.translate(-span,0);
          target.beginPath();
          target.moveTo(lower ? span+1 : -1,y);
          target.lineTo(lower ? -1 : span+1,y);
          target.lineTo(lower ? span+1 : -1,lower ? -24 : 30);
          target.closePath(); target.clip();
          target.drawImage(sheet,sx-2,92,2*span+4,92,-1,-20,span+2,46);
          target.restore();
        }
      }
      if (packCharge) voltSeam(target,points,chargePower(),.75);
    }
    function renderStarter(t) {
      const burst=game && t<1 ? game.burst : t;
      if (!burst) {
        ctx.save(); ctx.beginPath(); ctx.ellipse(-pointer * 8, STARTER_H + 16, STARTER_W * .8, 11, 0, 0, Math.PI * 2);
        ctx.shadowColor = '#00000070'; ctx.shadowBlur = 14; ctx.fillStyle = '#00000024'; ctx.fill(); ctx.restore();
        if (game?.p) {
          starterFace('body');
          looseStrip(t);
        } else starterFace();
        return;
      }

      // Keep the slit straight as the back of the pouch bows away. Each
      // ubu passes behind the front panel until it clears the cut edge.
      const open=ease(.05,.24,burst);
      const fall=110*ease(.05,.29,burst)+28*ease(.34,emptyAt.starter,burst);
      const mouth=fall-96, fade=ease(.36,emptyAt.starter,burst);
      if (fade<1) {
        ctx.save(); ctx.globalAlpha*=1-fade;
        ctx.beginPath(); ctx.moveTo(-256,mouth);
        ctx.quadraticCurveTo(0,mouth-86*open,256,mouth);
        ctx.closePath();
        ctx.fillStyle=gradient(ctx,0,mouth-44*open-1,0,mouth,[[0,'#7b7a8d'],[.23,'#393545'],[1,'#110d1f']]);
        ctx.fill(); ctx.strokeStyle='#fff5d9'; ctx.lineWidth=2*open; ctx.stroke();
        ctx.restore();
        ctx.save(); ctx.globalAlpha*=1-fade; ctx.translate(0,fall);
        starterFace('body'); ctx.restore();
      }
      if (game) {
        if (t<.48) looseStrip(t);
      } else if (t<.5) {
        const rip=ease(.05,.3,t);
        ctx.save(); ctx.globalAlpha*=1-ease(.25,.5,t);
        ctx.translate(-rip*40,-rip*135); ctx.rotate(-rip*.45);
        starterFace('strip'); ctx.restore();
      }
      // The detached strip is behind the emerging ubus. Only the straight
      // front edge of the pouch should hide them on their way out.
      if (fade<1) {
        ctx.save(); ctx.beginPath(); ctx.rect(-262,-300,524,300+mouth); ctx.clip();
        looseUbus(burst,mouth,false);
        ctx.restore();
      }
      looseUbus(burst,mouth,true);
    }

    // Compact-support metaballs merge into one surface, then pinch apart.
    // The small raster is reused; all colors and grain remain fixed per pack.
    function setupBlob() {
      if (!blobCanvas) {
        blobCanvas = document.createElement('canvas');
        // Leave space above and below the play area for stretched lobes.
        blobCanvas.width = 400; blobCanvas.height = 336;
        blobCtx = blobCanvas.getContext('2d');
        blobPixels = blobCtx.createImageData(blobCanvas.width, blobCanvas.height);
      }
      const indices = [];
      while (indices.length < 5) {
        const index = crypto.getRandomValues(new Uint8Array(1))[0] & 31;
        if (!indices.includes(index)) indices.push(index);
      }
      blobColors = indices.map(index => {
        const hex = paletteColor(index);
        return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
      });
      blobFaces = [];
    }

    function renderBlob(t) {
      const split = ease(currentType.separationStart, .60, t), become = game ? ease(.10, .4, t) : ease(.67, .84, t);
      const radius = mix(96, 66, split);
      const center = blobCanvas.height / 2;
      let reach = 0;
      const lobes = Array.from({ length: count }, (_, i) => {
        const angle = i * Math.PI * 2 / count - Math.PI / 2;
        const b = game?.parts[i];
        const x = b?.x ?? Math.cos(angle) * (48 + Math.sin(i * 3) * 12);
        const y = b?.y ?? (print && count === 1 ? 0 : Math.sin(angle) * (43 + Math.cos(i * 2) * 12));
        const size = radius * mix(1 + Math.sin(i * 2 + .5) * .13, 1, split) * (1-.16*(game?.p || 0)*(1-split));
        // An area-preserving ellipse elongated along the direction of the pull.
        const stretch = 1 + (b?.stretch || 0)*(1-split);
        const c = Math.cos(b?.axis || 0), s = Math.sin(b?.axis || 0);
        const u = 1/(size*size*stretch*stretch), v = stretch*stretch/(size*size);
        const cy = mix(y,0,split) + Math.sin(t*12+i*2)*5*Math.sin(split*Math.PI);
        reach = Math.max(reach, Math.abs(cy) + size * stretch);
        return { x: mix(x,(i-(count-1)/2)*104,split), y: cy,
          xx:c*c*u+s*s*v, xy:c*s*(u-v), yy:s*s*u+c*c*v };
      });
      const pixels = blobPixels.data;
      if (become < 1) {
        // Only evaluate rows within reach of the current shape.
        const rows = Math.min(center, Math.ceil(reach / 1.5));
        pixels.fill(0, 0, (center - rows) * 400 * 4);
        pixels.fill(0, (center + rows) * 400 * 4);
        for (let py = center - rows; py < center + rows; py++) {
          const y = (py + .5 - center) * 1.5;
          for (let px = 0; px < 400; px++) {
            const x = (px + .5) * 1.5 - 300, offset = (py * 400 + px) * 4;
            let field = 0, nx = 0, ny = 0, red = 0, green = 0, blue = 0, weight = 0;
            for (let i = 0; i < count; i++) {
              const l = lobes[i], dx = x-l.x, dy = y-l.y;
              const u = dx*l.xx+dy*l.xy, v = dx*l.xy+dy*l.yy;
              const a = 1-dx*u-dy*v;
              if (a <= 0) continue;
              const value = a*a*a, pigment = value*value;
              field += value;
              nx += u*a*a*140;
              ny += v*a*a*140;
              const rgb = blobColors[i % 5];
              red += rgb[0] * pigment; green += rgb[1] * pigment; blue += rgb[2] * pigment; weight += pigment;
            }
            const alpha = clamp((field - .22) * 28);
            pixels[offset + 3] = Math.round(alpha * 255);
            if (!alpha) continue;
            const normal = Math.hypot(nx, ny, .7);
            const light = clamp((nx * (-.38 + pointer * .22) + ny * (-.48 + pointerY * .22) + .64) / normal);
            const sheen = Math.pow(light, 12) * 58;
            const powder = (noise[(py % 128) * 128 + px % 128] / 255 - .5) * 10;
            const shade = .48 + light * .65;
            pixels[offset] = red / weight * shade + sheen + powder;
            pixels[offset + 1] = green / weight * shade + sheen + powder;
            pixels[offset + 2] = blue / weight * shade + sheen + powder;
          }
        }
        blobCtx.putImageData(blobPixels, 0, 0);
        if (print) {
          blobCtx.save(); blobCtx.globalCompositeOperation = 'source-atop';
          blobCtx.setTransform(2/3,0,0,2/3,200,center);
          blobCtx.globalAlpha = 1 - (game?.p ?? split);
          ink(blobCtx);
          blobCtx.restore();
        } else if (game) {
          // A stamp surfaces in each isolated bead and dissolves when the
          // colors flow back together. Stretch it along the same axis as the alloy.
          blobCtx.save(); blobCtx.globalCompositeOperation = 'source-atop';
          blobCtx.setTransform(2/3,0,0,2/3,200,center);
          for (const [i,l] of lobes.entries()) {
            let gap = Infinity;
            for (const other of lobes) if (l !== other) gap = Math.min(gap, Math.hypot(l.x-other.x,l.y-other.y));
            const visible = ease(54,98,gap);
            if (!visible) continue;
            const b = game.parts[i], theta = b.axis || 0, stretch = 1+(b.stretch || 0)*(1-split);
            blobCtx.save(); blobCtx.translate(l.x,l.y); blobCtx.globalAlpha = visible;
            blobCtx.rotate(theta); blobCtx.scale(stretch,1/stretch); blobCtx.rotate(-theta);
            press(blobCtx,0,0,33,'#fffffff0','#080823bb',hintHex(i));
            blobCtx.restore();
          }
          blobCtx.restore();
        }
        if (packHints?.some(h => h.textured)) {
          blobCtx.save(); blobCtx.globalCompositeOperation = 'source-atop';
          blobCtx.setTransform(2 / 3, 0, 0, 2 / 3, 200, center);
          // Pearly mica-like flecks embedded throughout the putty body indicate a special finish in the pack.
          for (let i = 0; i < count; i++) {
            const lobe = lobes[i];
            if (!lobe) continue;
            for (let j = 0; j < 18; j++) {
              const angle = j * 2.39996 + i * 1.25, spread = Math.sqrt((j + .5) / 18);
              const x = lobe.x + Math.cos(angle) * spread * 27;
              const y = lobe.y + Math.sin(angle) * spread * 16;
              const glint = .35 + .45 * Math.max(0, Math.cos(angle - pointer * .8 - pointerY * .5));
              blobCtx.beginPath(); blobCtx.ellipse(x, y, 1.1 + (j % 3) * .35, .65, angle, 0, Math.PI * 2);
              blobCtx.fillStyle = `rgba(249,241,221,${glint})`; blobCtx.fill();
              blobCtx.beginPath(); blobCtx.ellipse(x + .4, y + 1, 1, .4, angle, 0, Math.PI * 2);
              blobCtx.fillStyle = '#10121745'; blobCtx.fill();
            }
          }
          blobCtx.restore();
        }
      }
      ctx.save(); ctx.globalAlpha = silhouetteReveal ? 1 : 1 - ease(.94, 1, t);
      if (print) { const scale = 1-split/3; ctx.scale(scale,scale); }
      if (become < 1) {
        ctx.save(); ctx.globalAlpha *= 1 - become;
        ctx.drawImage(blobCanvas, -300, -center * 1.5, 600, blobCanvas.height * 1.5);
        if (packCharge) lobes.forEach(({ x, y }, i) => {
          if (game && Math.hypot(x,y)>90) arc(x, y, 0, 0, i);
          const a = i * Math.PI * 2 / count - Math.PI / 2;
          ctx.save(); ctx.translate(x, y); ctx.rotate(a + Math.PI / 2);
          edgeCharge(ctx, -15, -24, 15, -24, i);
          ctx.restore();
        });
        ctx.restore();
      }
      if (become) {
        for (let i = 0; i < count; i++) {
          const { x, y } = lobes[i], face = !silhouetteReveal && blobFaces[i];
          ctx.save();
          ctx.globalAlpha *= become;
          if (face) ctx.drawImage(face, x - 43, y - 43, 86, 86);
          else {
            // Stage reveals keep emerging ubus silhouetted; standalone previews use the brand face.
            candy(x, y, practice ? hintHex(i) : `rgb(${blobColors[i % 5].join(',')})`, 0, 42);
          }
          ctx.restore();
        }
      }
      ctx.restore();
    }

    async function prepareBlobFaces(models) {
      if (typeof ubuRender !== 'function') return [];
      return Promise.all(models.slice(0, count).map(async model => {
        let url;
        try {
          const svg = ubuRender(model, 'pack-preview');
          svg.setAttribute('width', '180'); svg.setAttribute('height', '180');
          url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
          const face = new Image(); face.src = url; await face.decode(); return face;
        } catch { return null; }
        finally { if (url) URL.revokeObjectURL(url); }
      }));
    }

    // Shared by the newer wrappers: the pack's hint colours, and whether it holds a special finish.
    const hintHex = i => packHints?.length ? packHints[i % packHints.length].background : candyColors[i % candyColors.length];
    const special = () => Boolean(packHints?.some(h => h.textured));
    function ball(x, y, r, hex) {
      const shade = ctx.createRadialGradient(x - r * .35, y - r * .4, r * .1, x, y, r);
      shade.addColorStop(0, tint(hex, .55)); shade.addColorStop(.45, hex); shade.addColorStop(1, tint(hex, -.4));
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = shade; ctx.fill();
    }

    // --- Gumball Capsule ---
    // A clear dome shows five gumballs in the pack's background colours over an opaque base;
    // glitter in the base plastic hints at a special finish. It twists, pops apart and lets them out.
    let gumballs = [], glitter = [];
    function setupGumball() {
      const rolls = crypto.getRandomValues(new Uint16Array(90)), u = i => rolls[i] / 65535;
      gumballs = [[-54, -24], [0, -26], [54, -24], [-27, -70], [27, -70]].map(([x, y], i) => ({ x: x + u(i) * 6 - 3, y: y + u(i + 5) * 6 - 3 }));
      glitter = Array.from({ length: 36 }, (_, i) => ({ a: .15 + u(10 + i) * 2.85, d: .25 + u(50 + i) * .65, s: .8 + u(i + 20) * 1.6 }));
    }
    function renderGumball(t) {
      const twist = game?.turn ?? ease(.04, .34, t), pop = game?.lift ?? ease(currentType.separationStart, .48, t), away = ease(.44, .6, t);
      const kick = game && !reduced.matches ? clamp(1 - (paintClock-game.hit)/320) : 0;
      const R = 112, base = hintHex(0), shake = game ? Math.sin(paintClock*.06)*kick*3 : Math.sin(t * 110) * 2.4 * Math.sin(Math.PI * twist);
      ctx.save(); ctx.translate(shake, 10);
      ctx.save(); ctx.globalAlpha = 1 - away;
      ctx.translate(0, pop * (game ? 36 : 22) + away * 120);
      ctx.beginPath(); ctx.ellipse(0, R + 6, R * .8, 10, 0, 0, Math.PI * 2); ctx.fillStyle = '#00000038'; ctx.filter = 'blur(6px)'; ctx.fill(); ctx.filter = 'none';
      ctx.restore();
      // Opaque base half, with a lip at the seam.
      ctx.save(); ctx.globalAlpha = 1 - away; ctx.translate(0, pop * (game ? 36 : 22) + away * 120);
      ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI); ctx.closePath();
      ctx.fillStyle = gradient(ctx, -R, 0, R * .6, R, [[0, tint(base, .3)], [.45, base], [1, tint(base, -.5)]]); ctx.fill();
      if (print) { ctx.save(); ctx.clip(); ink(ctx); ctx.restore(); }
      if (special()) {
        for (const g of glitter) {
          const x = Math.cos(g.a) * g.d * R, y = Math.sin(g.a) * g.d * R;
          ctx.globalAlpha = (1 - away) * (.35 + .65 * Math.abs(Math.sin(g.a * 7 + pointer * 2.5 + pointerY)));
          ctx.fillStyle = '#fff8e6'; ctx.fillRect(x - g.s / 2, y - g.s / 2, g.s, g.s);
        }
        ctx.globalAlpha = 1 - away;
      }
      ctx.fillStyle = gradient(ctx, -R, 0, R, 0, [[0, tint(base, .45)], [.5, tint(base, .15)], [1, tint(base, -.3)]]);
      ctx.fillRect(-R, -2, R * 2, 10);
      edgeCharge(ctx, 88, 3, -88, 3, 1);
      ctx.restore();
      // Gumballs jump as the dome pops, then give way to the ubus.
      ctx.save(); ctx.globalAlpha = 1 - ease(.44, .58, t);
      (game?.parts || gumballs).forEach((g, i) => {
        const y = game ? g.y - 10 : g.y - Math.sin(Math.PI * pop) * (22 + i * 4);
        const dye = hintHex(i);
        ball(g.x,y,25,dye);
        if (!print) {
          ctx.save(); ctx.translate(g.x,y); ctx.rotate((g.angle || 0) + .32*Math.sin(i*4));
          candyFace(ctx,22,dye,looks[i]);
          ctx.restore();
        }
        if (game?.ready && packCharge) edgeCharge(ctx,g.x-12,y+12,g.x+12,y+12,i);
      });
      ctx.restore();
      // Clear dome: tick marks along its rim travel as it twists; it then flies off.
      ctx.save(); ctx.globalAlpha = (1 - away) * (1 - .75*(game?.lift || 0));
      ctx.translate(away * 60, -pop * 60 - away * 170); ctx.rotate(-pop * .3 - away * .5);
      if (game) ctx.translate(0, -game.p*12);
      edgeCharge(ctx, -88, 0, 88, 0);
      ctx.beginPath(); ctx.arc(0, 0, R, Math.PI, Math.PI * 2); ctx.closePath();
      ctx.fillStyle = '#ffffff12'; ctx.fill();
      if (print) { ctx.save(); ctx.clip(); ink(ctx); ctx.restore(); }
      ctx.strokeStyle = '#ffffff66'; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.beginPath(); ctx.arc(-14 + pointer * 10, -6 + pointerY * 6, R * .78, Math.PI * 1.12, Math.PI * 1.42);
      ctx.strokeStyle = '#ffffffaa'; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = '#ffffff55'; ctx.lineWidth = 2;
      for (let k = 0; k < 9; k++) {
        const x = ((k * 26 + twist * 140 + 234) % 234) - 117;
        if (Math.abs(x) > R - 6) continue;
        ctx.beginPath(); ctx.moveTo(x, -12); ctx.lineTo(x, -3); ctx.stroke();
      }
      ctx.restore();
      ctx.restore();
    }

    // --- Speckled Egg ---
    // Speckled in the pack's colours, with an iridescent sheen when a special finish is inside.
    // The player taps it three times to crack it; then it hatches.
    const shellPrint = [[-19,-73,-.38],[42,-32,.35],[-51,-6,.19],[12,29,-.26],[-30,75,.42]];
    let speckles = [], crack = [], eggTaps = 0, knockAt = -1e9;
    function setupEgg() {
      const rolls = crypto.getRandomValues(new Uint16Array(260)), u = i => rolls[i] / 65535;
      speckles = Array.from({ length: 70 }, (_, i) => ({ x: u(i) * 180 - 90, y: u(i + 70) * 230 - 115, r: 1.5 + u(i + 140) * 4.5, c: i % 5 }));
      crack = Array.from({ length: 11 }, (_, i) => ({ x: -96 + i * 19.2, y: -6 + (i % 2 ? -1 : 1) * (6 + u(220 + i) * 8) }));
      eggTaps = 0; knockAt = -1e9;
    }
    const shellCurves = [[60,-118,94,-28,92,28],[90,88,50,116,0,116],[-50,116,-90,88,-92,28],[-94,-28,-60,-118,0,-118]];
    function eggPath(target) {
      target.beginPath(); target.moveTo(0, -118);
      for (const curve of shellCurves) target.bezierCurveTo(...curve);
      target.closePath();
    }
    function eggOutline() {
      const points = [];
      for (const [i,curve] of shellCurves.entries()) {
        const start = shellCurves[(i+3)%4];
        for (let k=0;k<12;k++) {
          const t=k/12, s=1-t;
          const axis = j => s*s*s*start[j+4]+3*s*s*t*curve[j]+3*s*t*t*curve[j+2]+t*t*t*curve[j+4];
          points.push({x:axis(0),y:axis(1)});
        }
      }
      return points;
    }
    function eggShell(target = ctx) {
      const pale = tint(hintHex(0), .62);
      eggPath(target);
      const body = target.createRadialGradient(-30 + pointer * 12, -50 + pointerY * 10, 8, 0, 10, 140);
      body.addColorStop(0, tint(pale, .6)); body.addColorStop(.55, pale); body.addColorStop(1, tint(hintHex(0), .05));
      target.fillStyle = body; target.fill();
      target.save(); eggPath(target); target.clip();
      for (const sp of speckles) { target.beginPath(); target.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2); target.fillStyle = hintHex(sp.c) + 'cc'; target.fill(); }
      if (!print) shellPrint.forEach(([x,y,angle],i) => {
        target.save(); target.translate(x,y); target.rotate(angle);
        target.scale(1-Math.abs(x)*.003,1-Math.abs(y)*.002);
        const dye = hintHex(i);
        target.beginPath(); target.arc(0,0,13,0,7); target.fillStyle = dye; target.fill();
        candyFace(target,13,dye,looks[i]);
        target.restore();
      });
      if (special()) {
        target.globalCompositeOperation = 'screen'; target.globalAlpha *= .32;
        target.fillStyle = gradient(target, -100 + pointer * 40, -120, 100 + pointer * 40, 120, [[0, '#ff9ad5'], [.3, '#9ec5ff'], [.55, '#a8ffd8'], [.8, '#ffe9a0'], [1, '#ff9ad5']]);
        target.fillRect(-100, -120, 200, 240);
      }
      target.restore();
      if (print) { target.save(); eggPath(target); target.clip(); ink(target); target.restore(); }
      if (target !== ctx) return;
      const shown = Math.min(1, eggTaps / 3), mid = (crack.length - 1) / 2;
      const chargeShown = packCharge ? Math.min(1, .18 + packCharge * .16 + shown * .45) : 0;
      const crackSpan = Math.max(shown, chargeShown);
      if (crackSpan) {
        const pts = crack.filter((_, i) => Math.abs(i - mid) <= mid * crackSpan + .01);
        if (pts.length >= 2) {
          if (packCharge) {
            const pwr = Math.min(1.15, chargePower() + shown * .24);
            ctx.save(); eggPath(ctx); ctx.clip();
            edgeCharge(ctx, pts[0].x, pts[0].y, pts.at(-1).x, pts.at(-1).y);
            voltSeam(ctx, pts, pwr, .82 + shown * .25);
            if (packCharge >= 3) {
              for (let i = 1; i < pts.length - 1; i += 2) {
                const p = pts[i], dir = i % 4 === 1 ? -1 : 1;
                voltSeam(ctx, [p, { x: p.x + (i % 3 - 1) * 6, y: p.y + dir * (9 + 15 * pwr) }], pwr * .7, .52);
              }
            }
            ctx.restore();
          } else {
            ctx.beginPath(); pts.forEach((pt, i) => i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y));
            ctx.strokeStyle = '#ffffff70'; ctx.lineWidth = 2; ctx.save(); ctx.translate(.8, 1.4); ctx.stroke(); ctx.restore();
            ctx.strokeStyle = tint(hintHex(0), -.7); ctx.lineWidth = 2.4; ctx.lineJoin = 'round'; ctx.stroke();
          }
        }
      }
    }
    function renderEgg(t) {
      // Stamp the original artwork once per frame. Every chip keeps the speckles
      // and printed ink it actually broke off with, even after another split.
      if (game?.parts.length > 1) {
        ensureSheet();
        sheetCtx.setTransform(2,0,0,2,600,360);
        sheetCtx.clearRect(-110,-125,220,250);
        eggShell(sheetCtx);
        for (const [index,ray] of game.cracks.entries()) {
          sheetCtx.beginPath(); sheetCtx.moveTo(ray[0].x,ray[0].y);
          for (let j=1;j<ray.length;j++) sheetCtx.lineTo(ray[j].x,ray[j].y);
          for (let j=ray.length-2;j>=0;j--) sheetCtx.lineTo(ray[j].x+1.9*(1-j/ray.length),ray[j].y+.85);
          sheetCtx.fillStyle='#3a211bc9'; sheetCtx.fill();
          if (packCharge && index>=game.cracks.length-18) voltSeam(sheetCtx,ray,chargePower(),.5);
        }
        const fly = ease(currentType.separationStart,.5,t);
        const kick = reduced.matches ? 0 : Math.sin(Math.PI*clamp((paintClock-game.hit)/158));
        ctx.save(); ctx.translate(0,4);
        if (!game.ready) ctx.scale(1+.018*kick,1-.035*kick);
        for (const [i,b] of game.parts.entries()) {
          ctx.save();
          ctx.globalAlpha *= 1-fly;
          ctx.translate(b.x*(1+fly),b.y*(1+fly)+fly*fly*113);
          ctx.rotate(b.angle + Math.sin(i*3)*fly);
          ctx.translate(-b.cx,-b.cy);
          ctx.beginPath();
          for (const p of b.poly) ctx.lineTo(p.x,p.y);
          ctx.closePath();
          ctx.lineJoin='round';
          const edge = Math.min(1,b.r/11);
          ctx.strokeStyle='#351f19bd'; ctx.lineWidth=game.ready ? 3*edge : 2;
          ctx.stroke(); ctx.clip();
          const r=Math.ceil(b.extent)+1, x=Math.floor(b.cx)-r, y=Math.floor(b.cy)-r;
          ctx.drawImage(sheet,600+2*x,360+2*y,4*r,4*r,x,y,2*r,2*r);
          ctx.strokeStyle='#fff6dfce'; ctx.lineWidth=4.4*edge; ctx.stroke();
          ctx.strokeStyle='#351e18df'; ctx.lineWidth=2*edge; ctx.stroke();
          if (packCharge && i<8) voltSeam(ctx,b.poly.slice(-7),chargePower(),.85);
          ctx.restore();
        }
        ctx.restore();
        return;
      }
      const now = preview ? paintClock : performance.now(), since = now - knockAt;
      const rock = since < 700 ? Math.sin(since / 34) * Math.exp(-since / 200) * .16 : 0;
      if (since < 700) requestPaint();
      const lift = ease(currentType.separationStart, .3, t), drop = ease(.2, .48, t);
      ctx.save(); ctx.translate(0, 4); ctx.rotate(rock);
      ctx.save(); ctx.globalAlpha = 1 - drop;
      ctx.beginPath(); ctx.ellipse(0, 122, 70, 9, 0, 0, Math.PI * 2); ctx.fillStyle = '#00000038'; ctx.filter = 'blur(6px)'; ctx.fill(); ctx.filter = 'none';
      ctx.restore();
      if (!lift) { eggShell(); ctx.restore(); return; }
      // Hatching: the shell parts along the crack; the cap tips off and the base sinks away.
      // One side of the crack: the cap above it (edge -170) or the base below it (edge 170).
      const half = edge => { ctx.beginPath(); ctx.moveTo(-130, edge); ctx.lineTo(130, edge); for (let i = crack.length - 1; i >= 0; i--) ctx.lineTo(crack[i].x, crack[i].y); ctx.closePath(); };
      ctx.save(); ctx.globalAlpha = 1 - drop; ctx.translate(0, drop * 14);
      half(170); ctx.clip(); eggShell();
      ctx.restore();
      const side = game?.x < 0 ? -1 : 1;
      ctx.save(); ctx.globalAlpha = 1 - ease(.18, .4, t); ctx.translate(side * lift * 86, -lift * 150); ctx.rotate(side * lift * .7);
      half(-170); ctx.clip(); eggShell();
      ctx.restore();
      ctx.restore();
    }

    // --- Gift Box ---
    // A box seen from slightly above and to the side: front, side and lid top, each wrapped in
    // paper printed with skaters in the pack's colours, tied with a satin ribbon, or a gold foil ribbon when a
    // special finish is inside. The view shifts with the pointer. The ribbon slips off, the lid
    // pops and the box falls away.
    let wrappingPaper;
    function setupGift() { wrappingPaper = null; }
    // Print one sheet per gift. Every face (including the moving lid) uses
    // the same scale so the skaters don't stretch with the box perspective.
    function giftSheet() {
      const sheet=document.createElement('canvas');
      sheet.width=624;sheet.height=402;
      const g=sheet.getContext('2d');
      g.scale(3,3);
      g.fillStyle='#222341';g.fillRect(0,0,208,134);
      for (let row=0;row<4;row++) for (let col=-1;col<6;col++) {
        const x=16+col*39+(row%2)*18,y=13+row*36;
        const i=(col+row*2+5)%5;
        const a=(row+col)%2 ? .35 : -.35;
        g.save();g.translate(x,y);g.rotate(a);
        g.beginPath();g.arc(0,0,16,0,7);g.fillStyle='#fff4da';g.fill();
        player(g,0,0,14,hintHex(i),looks[(i+row)%5]);
        g.restore();
        // Little glints in the space between the printed skaters.
        g.fillStyle=hintHex((i+2)%5);g.beginPath();
        g.moveTo(x+18,y+7);g.lineTo(x+20,y+12);g.lineTo(x+25,y+13);
        g.lineTo(x+20,y+14);g.lineTo(x+18,y+19);g.lineTo(x+17,y+14);
        g.lineTo(x+12,y+13);g.lineTo(x+17,y+12);g.fill();
      }
      return sheet;
    }
    function ribbonFill(x1, y1, x2, y2) {
      return special()
        ? gradient(ctx, x1 + pointer * 30, y1, x2 + pointer * 30, y2, [[0, '#fff0d4'], [.35, '#e2b25e'], [.5, '#8f5f24'], [.62, '#ffe1a8'], [1, '#c48a3c']])
        : gradient(ctx, x1, y1, x2, y2, [[0, '#fbf7f0'], [.6, '#e4dccf'], [1, '#bdb3a4']]);
    }
    function paper(w, h) {
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
      if (!print) {
        wrappingPaper ||= giftSheet();
        ctx.drawImage(wrappingPaper,0,0,208,134);
        ctx.restore();
        return;
      }
      ctx.fillStyle = tint(hintHex(0), -.12); ctx.fillRect(0, 0, w, h);
      ctx.lineWidth = 15;
      for (let k = -14; k < 14; k++) {
        ctx.strokeStyle = hintHex((k + 20) % 5); ctx.beginPath();
        ctx.moveTo(k * 22, h + 10); ctx.lineTo(k * 22 + h + 20, -10); ctx.stroke();
      }
      ctx.restore();
    }
    // Draws in a face's own coordinates (w x h) mapped onto the parallelogram from (x, y) along u and v.
    function face(x, y, u, v, w, h, draw) {
      ctx.save(); ctx.transform(u[0] / w, u[1] / w, v[0] / h, v[1] / h, x, y);
      ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
      draw(w, h);
      ctx.restore();
    }
    // A wrapped block with a printed lid or recessed interior in depth d.
    function block(x, y, w, h, d, top, ribbon, untie) {
      const shade = (w2, h2, fill) => { ctx.fillStyle = fill; ctx.fillRect(0, 0, w2, h2); };
      const band = (fx, fy, fw, fh) => { ctx.save(); ctx.globalAlpha *= 1 - untie; ctx.fillStyle = ribbonFill(fx, fy, fx + fw, fy + fh); ctx.fillRect(fx, fy, fw, fh); ctx.restore(); };
      face(x + w, y, d, [0, h], 60, h, (fw, fh) => { paper(fw, fh); shade(fw, fh, '#00000052'); if (ribbon) band(23, 0, 14, fh); });
      face(x, y, [w, 0], d, w, 60, (fw, fh) => {
        paper(fw, fh);
        if (top) {
          shade(fw, fh, '#ffffff1e');
          if (ribbon) { band(fw / 2 - 14, 0, 28, fh); band(0, 23, fw, 14); }
        } else {
          ctx.fillStyle = gradient(ctx, 0, 0, 0, fh, [[0, tint(hintHex(0), -.85)], [1, tint(hintHex(0), -.47)]]);
          ctx.fillRect(4, 4, fw - 8, fh - 8);
        }
      });
      face(x, y, [w, 0], [0, h], w, h, (fw, fh) => {
        paper(fw, fh);
        shade(fw, fh, gradient(ctx, 0, 0, fw, fh, [[0, '#ffffff22'], [.5, '#ffffff00'], [1, '#00000030']]));
        if (ribbon) band(fw / 2 - 14, 0, 28, fh);
        if (!top) ink(ctx,fw/2,fh/2);
      });
    }
    function renderGift(t) {
      const untie = game?.p ?? ease(.04, .3, t), lid = ease(currentType.separationStart, .44, t), fall = ease(.42, .62, t);
      // Depth runs back and up; the pointer turns the box a little.
      const d = [40 + pointer * 14, -26 + pointerY * 7];
      ctx.save(); ctx.translate(-14, 10);
      if (game?.drag && !game.ready) ctx.rotate(Math.sin(paintClock*.048) * .034 * untie);
      ctx.save(); ctx.globalAlpha = 1 - fall;
      ctx.beginPath(); ctx.ellipse(14, 112, 124, 11, 0, 0, Math.PI * 2); ctx.fillStyle = '#00000038'; ctx.filter = 'blur(6px)'; ctx.fill(); ctx.filter = 'none';
      ctx.restore();
      ctx.save(); ctx.globalAlpha = 1 - fall; ctx.translate(0, fall * 70);
      block(-96, -28, 192, 134, d, false, true, untie);
      edgeCharge(ctx, 88, -28, -88, -28, 1);
      ctx.restore();
      // The lid overhangs the box a little; the bow sits on its top face.
      ctx.save(); ctx.globalAlpha = 1 - ease(.36, .52, t);
      if (game) {
        ctx.translate(game.lid.x+14,game.lid.y-10);
        ctx.rotate(game.lid.angle);
        ctx.translate(-20,59);
      }
      ctx.translate(-lid * 70, -lid * 150); ctx.rotate(-lid * .8);
      block(-104, -64, 208, 36, [d[0] * 1.04, d[1] * 1.04], true, true, untie);
      ctx.fillStyle = '#00000030'; ctx.fillRect(-104, -28, 208, 3);
      edgeCharge(ctx, -94, -28, 94, -28);
      ctx.save(); ctx.globalAlpha *= 1 - untie;
      ctx.translate(d[0] / 2, -64 + d[1] / 2 - untie * 30); ctx.scale(1 - untie * .6, 1 - untie * .6);
      for (const side of [-1, 1]) {
        ctx.save(); ctx.rotate(side * .5);
        if (game && side * game.x < 0) ctx.scale(1-untie*.85,1);
        ctx.beginPath(); ctx.ellipse(side * 30, -10, 32, 17, 0, 0, Math.PI * 2); ctx.fillStyle = ribbonFill(side * 60, -28, 0, 8); ctx.fill();
        ctx.beginPath(); ctx.ellipse(side * 30, -10, 15, 6, 0, 0, Math.PI * 2); ctx.fillStyle = '#00000030'; ctx.fill();
        ctx.restore();
      }
      ctx.beginPath(); ctx.arc(0, -4, 12, 0, Math.PI * 2); ctx.fillStyle = ribbonFill(-12, -16, 12, 8); ctx.fill();
      ctx.restore();
      ctx.restore();
      ctx.restore();
      if (game && untie && !fall) {
        ctx.save(); ctx.globalAlpha *= 1-lid;
        const rope=game.rope, end=rope.at(-1);
        ctx.beginPath(); ctx.moveTo(rope[0].x,rope[0].y);
        for (let i=1;i<rope.length-1;i++) {
          const a=rope[i], b=rope[i+1];
          ctx.quadraticCurveTo(a.x,a.y,(a.x+b.x)/2,(a.y+b.y)/2);
        }
        ctx.lineTo(end.x,end.y);
        ctx.lineJoin='round'; ctx.strokeStyle='#27140f77'; ctx.lineWidth=16; ctx.stroke();
        ctx.lineWidth=13; ctx.strokeStyle=ribbonFill(rope[0].x,rope[0].y,end.x,end.y); ctx.stroke();
        ctx.translate(-1,-2); ctx.strokeStyle='#fff8'; ctx.lineWidth=2; ctx.stroke();
        if (packCharge) voltSeam(ctx,rope,chargePower(),.88);
        ctx.restore();
      }
    }

    // --- Fortune Cookie ---
    // A golden folded cookie holding a fortune slip printed with five dots in the pack's colours; a
    // dusting of gold hints at a special finish. It strains, snaps in two and the slip unfurls
    // as the ubus appear.
    let crumbs = [], dust = [], cookieLayer, cookieLayerCtx;
    function setupCookie() {
      const rolls = crypto.getRandomValues(new Uint16Array(160)), u = i => rolls[i] / 65535;
      crumbs = Array.from({ length: 26 }, (_, i) => ({ x: u(i) * 210 - 105, y: u(i + 26) * 90 - 50, r: .8 + u(i + 52) * 1.8 }));
      dust = Array.from({ length: 30 }, (_, i) => ({ x: u(i + 80) * 200 - 100, y: u(i + 110) * 80 - 50 }));
    }
    // Two broad wafer faces overlap in three-quarter view. The long diagonal fold curls into
    // the crown; the rear wing ends above the pointed front wing, leaving an open notch.
    function cookiePath(ctx) {
      ctx.beginPath(); ctx.moveTo(-120, -6);
      ctx.bezierCurveTo(-103, -63, -25, -112, 37, -91);
      ctx.bezierCurveTo(93, -73, 137, -22, 124, 31);
      ctx.bezierCurveTo(112, 86, 27, 120, -64, 104);
      ctx.bezierCurveTo(-88, 100, -84, 86, -72, 65);
      ctx.lineTo(-36, 10);
      ctx.bezierCurveTo(-67, 14, -105, 8, -117, 1);
      ctx.quadraticCurveTo(-122, -2, -120, -6); ctx.closePath();
    }
    function cookieFront(ctx) {
      ctx.beginPath(); ctx.moveTo(-73, 76);
      ctx.bezierCurveTo(-46, 28, -7, -24, 33, -66);
      ctx.bezierCurveTo(46, -80, 35, -85, 25, -75);
      ctx.bezierCurveTo(38, -101, 76, -75, 97, -46);
      ctx.bezierCurveTo(122, -13, 124, 20, 106, 48);
      ctx.bezierCurveTo(80, 88, 14, 109, -56, 96);
      ctx.bezierCurveTo(-77, 93, -82, 92, -73, 76); ctx.closePath();
    }
    function cookieBody(ctx) {
      cookiePath(ctx); ctx.fillStyle = gradient(ctx, -65, -85, 65, 105, [[0, '#f4d496'], [.5, '#e9bd75'], [1, '#bc803d']]); ctx.fill();
      ctx.strokeStyle = '#895025'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.stroke();
      ctx.save(); cookiePath(ctx); ctx.clip();
      // The rear face folds down toward the long crease instead of forming a rounded lobe.
      ctx.beginPath(); ctx.moveTo(-119, -5);
      ctx.bezierCurveTo(-77, 25, -9, -29, 29, -73);
      ctx.lineTo(-34, 13); ctx.lineTo(-121, 12); ctx.closePath();
      ctx.fillStyle = '#c28a4670'; ctx.fill();
      ctx.beginPath(); ctx.moveTo(-117, -7);
      ctx.quadraticCurveTo(-121, 3, -79, 7);
      ctx.strokeStyle = '#fff0bd'; ctx.lineWidth = 3; ctx.stroke();
      // A dark, tapered pocket follows the front face from its rolled tip into the crown.
      ctx.beginPath(); ctx.moveTo(-69, 92);
      ctx.bezierCurveTo(-40, 34, -3, -17, 35, -63);
      ctx.bezierCurveTo(54, -85, 31, -93, 22, -74);
      ctx.bezierCurveTo(35, -87, 40, -78, 28, -68);
      ctx.bezierCurveTo(-13, -25, -51, 29, -79, 80); ctx.closePath();
      ctx.fillStyle = '#875025'; ctx.fill();
      if (packCharge) {
        const pwr = chargePower();
        const tSpan = .28 + packCharge * .144;
        const pocketPts = [
          { x: mix(-32, -68, tSpan), y: mix(14, 88, tSpan) },
          { x: -12, y: -6 },
          { x: mix(6, 34, tSpan), y: mix(-28, -63, tSpan) }
        ];
        edgeCharge(ctx, -35, 12, 31, -67);
        voltSeam(ctx, pocketPts, pwr, .88);
      }
      cookieFront(ctx);
      ctx.fillStyle = gradient(ctx, -35 + pointer * 15, -65, 95 + pointer * 15, 85, [[0, '#ffe3a2'], [.52, '#efc781'], [1, '#d29b53']]);
      ctx.fill();
      ctx.save(); cookieFront(ctx); ctx.clip();
      // A broad crescent of toasted shading gives the folded face depth.
      ctx.beginPath(); ctx.moveTo(67, -76);
      ctx.bezierCurveTo(110, -6, 83, 49, 7, 80);
      ctx.bezierCurveTo(99, 64, 139, 9, 98, -47); ctx.closePath();
      ctx.fillStyle = '#b77a3355'; ctx.fill();
      for (const c of crumbs) { ctx.beginPath(); ctx.ellipse(c.x, c.y, c.r, c.r * .55, -.4, 0, Math.PI * 2); ctx.fillStyle = '#a86a2a40'; ctx.fill(); }
      if (!print) {
        ctx.save(); ctx.translate(42,26); ctx.rotate(-.56); ctx.scale(1,.86);
        press(ctx,0,0,32,'#ffe299','#a25a20','#cf8a43');
        ctx.restore();
      }
      if (grainPattern) { ctx.fillStyle = grainPattern; ctx.fillRect(-125, -105, 255, 220); }
      ctx.save();
      const shellAlpha = ctx.globalAlpha;
      if (special()) for (const d of dust) {
        ctx.globalAlpha = shellAlpha * (.4 + .6 * Math.abs(Math.sin(d.x * .2 + pointer * 3 + pointerY)));
        ctx.fillStyle = '#fff1c4'; ctx.fillRect(d.x, d.y, 1.8, 1.8);
      }
      ctx.restore();
      ctx.restore();
      if (print) { ctx.save(); cookiePath(ctx); ctx.clip(); ink(ctx); ctx.restore(); }
      // The pale curled lip ends in a thin toasted edge along the bottom of the wafer.
      ctx.beginPath(); ctx.moveTo(23, -77);
      ctx.bezierCurveTo(47, -99, 61, -71, 32, -47);
      ctx.strokeStyle = '#fff0bd'; ctx.lineWidth = 3.5; ctx.lineCap = 'round'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-72, 79);
      ctx.bezierCurveTo(-87, 94, -49, 98, -18, 98);
      ctx.bezierCurveTo(52, 98, 117, 57, 116, 6);
      ctx.strokeStyle = '#fff0bd'; ctx.lineWidth = 4; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-66, 95);
      ctx.bezierCurveTo(-5, 113, 87, 86, 114, 38);
      ctx.strokeStyle = '#945a2a'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.restore();
    }
    function fortuneSlip(ctx, rise, unfurl) {
      ctx.save(); ctx.translate(mix(53, 0, rise), mix(99, 4, rise)); ctx.rotate(.65 * (1 - unfurl));
      const w = mix(70, 220, unfurl), h = mix(22, 48, unfurl), curl = unfurl * 5;
      ctx.beginPath(); ctx.moveTo(-w / 2, -h / 2 + curl);
      ctx.bezierCurveTo(-w / 6, -h / 2 - curl, w / 6, -h / 2 + curl, w / 2, -h / 2);
      ctx.lineTo(w / 2, h / 2 - curl);
      ctx.bezierCurveTo(w / 6, h / 2 + curl, -w / 6, h / 2 - curl, -w / 2, h / 2); ctx.closePath();
      ctx.fillStyle = gradient(ctx, 0, -h / 2, 0, h / 2, [[0, '#fffdf6'], [.6, '#f5f0e2'], [1, '#e4dac4']]); ctx.fill();
      ctx.strokeStyle = '#b7a78c'; ctx.lineWidth = 1; ctx.stroke();
      for (let i = 0; i < 5; i++) {
        const x = (i-2)*mix(13,24,unfurl)-10*unfurl;
        player(ctx,x,0,mix(5,10.5,unfurl),hintHex(i),looks[i],.18*Math.sin(i*4));
      }
      ctx.restore();
    }
    function cookieCrease(ctx) {
      ctx.bezierCurveTo(50, -88, 48, -79, 33, -66);
      ctx.bezierCurveTo(10, -46, -16, -18, -36, 10);
    }
    function cookieHalf(ctx, side, turn, apart, shell) {
      ctx.save();
      // Rotate the existing diagonal crease upright. The foreshortened rear wing unfolds as
      // it turns, so both mouths face the fortune instead of cutting across either wafer face.
      ctx.translate((side * 92 + 20) * turn + side * apart * 70, (side < 0 ? 48 : -4) * turn + apart * 55);
      ctx.scale(side < 0 ? 1 + turn * .2 : 1, side < 0 ? 1 + turn * .5 : 1);
      ctx.rotate(-.58 * turn + side * apart * .12);
      if (shell) {
        ctx.beginPath(); ctx.moveTo(37, -140); ctx.lineTo(37, -91);
        cookieCrease(ctx);
        ctx.lineTo(-140, 50); ctx.lineTo(-160, 140);
        ctx.lineTo(side * 160, 140); ctx.lineTo(side * 160, -140); ctx.closePath(); ctx.clip();
        cookieBody(ctx);
      } else if (turn) {
        // Close the cavity against the actual curved cut, including the front wing's rolled
        // tip. A straight chord here leaves a gap at the crown and buries the opposite rim.
        const bx = side < 0 ? -36 : -75, by = side < 0 ? 10 : 91;
        const depth = -side * 42 * turn, nx = depth * .82, ny = depth * .57;
        const rim = () => ctx.bezierCurveTo(mix(37, bx, .75) + nx, mix(-91, by, .75) + ny,
          50 + nx * .65, -88 + ny * .15, 37, -91);
        ctx.beginPath(); ctx.moveTo(37, -91);
        cookieCrease(ctx);
        if (side > 0) { ctx.lineTo(-72, 65); ctx.quadraticCurveTo(-82, 83, bx, by); }
        rim(); ctx.closePath();
        ctx.fillStyle = gradient(ctx, 37, -91, bx, by, [[0, '#6c3517'], [.5, '#8b441c'], [1, '#4d2512']]); ctx.fill();
        ctx.beginPath(); ctx.moveTo(bx, by); rim();
        ctx.strokeStyle = '#a9682c'; ctx.lineWidth = 5; ctx.lineCap = 'butt'; ctx.stroke();
        ctx.strokeStyle = '#f4ce83'; ctx.lineWidth = 2; ctx.stroke();
        ctx.save(); ctx.globalAlpha *= turn;
        edgeCharge(ctx, bx + nx * .35, by + ny * .35, 32 + nx * .35, -80 + ny * .35, side + 1);
        ctx.restore();
      }
      ctx.restore();
    }
    function renderCookie(t) {
      const strain = game?.p ?? ease(.04, .26, t), apart = ease(.65, .84, t);
      const snap = mix((game?.snap || 0)*.62,1,ease(currentType.separationStart,.49,t));
      const slip = mix(game?.snap || 0,1,ease(.27,.49,t));
      if (apart === 1) return;
      const shiver = Math.sin(t * 160) * 1.6 * strain * (1 - snap);
      let target = ctx;
      // Flatten the opaque shell, hollow and paper before fading. Reuse a screen-sized layer
      // only during the fade, preserving the current device scale and pointer transform.
      if (apart) {
        if (!cookieLayer) { cookieLayer = document.createElement('canvas'); cookieLayerCtx = cookieLayer.getContext('2d'); }
        if (cookieLayer.width !== canvas.width || cookieLayer.height !== canvas.height) {
          cookieLayer.width = canvas.width; cookieLayer.height = canvas.height;
        }
        target = cookieLayerCtx;
        target.resetTransform(); target.clearRect(0, 0, cookieLayer.width, cookieLayer.height);
        target.setTransform(ctx.getTransform());
      }
      target.save(); target.translate(shiver, 14);
      target.save();
      target.globalAlpha *= 1-slip;
      target.beginPath(); target.ellipse(0, 115, 110, 10, 0, 0, Math.PI * 2); target.fillStyle = '#00000038'; target.filter = 'blur(6px)'; target.fill();
      target.restore();
      // Only the tip peeks out at rest; the enlarged fortune bridges the open mouths.
      if (!snap) {
        if (game) {
          const squeeze = strain * .13 + (game.drag ? .065 : 0);
          target.scale(1 - squeeze, 1 + squeeze*.54);
          target.rotate(squeeze * -.65);
        }
        fortuneSlip(target, 0, 0); cookieBody(target);
        if (game && strain) {
          target.strokeStyle = '#86431c'; target.lineWidth = 2;
          target.beginPath(); target.moveTo(-55,63);
          for (let i=1; i<=strain*14; i++) target.lineTo(-55+8*i,63-9*i+(i%2)*12);
          target.stroke();
          const a = clamp((paintClock-game.hit)/460);
          target.globalAlpha *= 1-a;
          for (let i=0; i<game.step+2; i++) {
            target.fillStyle = i%2 ? '#dd9346' : '#ffe3ac';
            target.fillRect(-55+Math.sin(i*17)*a*70,62+a*a*94-i*3,5,4);
          }
        }
        target.restore(); return;
      }
      function halves(shell) {
        for (const side of [-1,1]) {
          const b = game?.parts[+(side>0)];
          target.save();
          if (b) {
            target.translate(b.x,b.y-14);
            target.rotate(b.angle);
            target.translate(-b.cx,-b.cy);
            const scale = 1-.24*game.snap*(1-apart);
            target.scale(scale,scale);
            target.translate(side<0 ? 65 : -59,side<0 ? 22 : -31);
          }
          cookieHalf(target,side,snap,apart,shell);
          target.restore();
        }
      }
      halves(false);
      target.save();
      if (game) {
        const b=game.paper;
        target.translate(b.x,b.y-14);
        target.rotate(b.angle);
        target.translate(0,-4);
      }
      fortuneSlip(target, slip, slip);
      target.restore();
      halves(true);
      target.restore();
      if (apart) {
        ctx.save(); ctx.resetTransform(); ctx.globalAlpha *= 1 - apart;
        ctx.drawImage(cookieLayer, 0, 0); ctx.restore();
      }
    }

    // --- Wax-Sealed Envelope ---
    // A cream envelope with an airmail border in the pack's colours, closed with a wax seal
    // pressed with the oomark: red wax, or gold when a special finish is inside. The seal cracks,
    // the flap opens and the ubus climb out.
    let sealEdge = [];
    function setupEnvelope() {
      const rolls = crypto.getRandomValues(new Uint16Array(28));
      sealEdge = Array.from(rolls, value => 29 + value / 65535 * 3.5);
    }
    function waxColors() { return special() ? ['#f3cf7c', '#c8922f', '#7d5517'] : ['#d9504f', '#a8232d', '#5e0f16']; }
    function sealBlob(r = 1) {
      ctx.beginPath();
      sealEdge.forEach((radius, i) => { const a = i / sealEdge.length * Math.PI * 2, x = Math.cos(a) * radius * r, y = Math.sin(a) * radius * r; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.closePath();
    }
    // The oomark pressed into the wax: two rings and a bar, raised with a light upper edge.
    function sealMark() {
      const draw = (dx, dy, color) => {
        ctx.save(); ctx.translate(dx, dy); ctx.scale(.15, .15); ctx.strokeStyle = color;
        ctx.lineWidth = 35.3; for (const cx of [-59.45, 59.44]) { ctx.beginPath(); ctx.arc(cx, -34.5, 48.38, 0, Math.PI * 2); ctx.stroke(); }
        ctx.lineWidth = 53; ctx.beginPath(); ctx.moveTo(-75.96, 74.05); ctx.lineTo(75.95, 74.05); ctx.stroke();
        ctx.restore();
      };
      const [light, mid, dark] = waxColors();
      draw(.9, 1.1, dark); draw(-.6, -.7, light); draw(0, 0, mid);
    }
    function seal(crackOpen) {
      const [light, mid, dark] = waxColors();
      for (const side of crackOpen ? [-1, 1] : [0]) {
        ctx.save();
        if (side) { ctx.translate(side * crackOpen * 10, crackOpen * 6); ctx.rotate(side * crackOpen * .25); ctx.beginPath(); ctx.rect(side < 0 ? -40 : 0, -40, 40, 80); ctx.clip(); }
        sealBlob(1.06); ctx.fillStyle = dark; ctx.fill();
        sealBlob();
        const wax = ctx.createRadialGradient(-10 + pointer * 6, -12 + pointerY * 5, 3, 0, 0, 34);
        wax.addColorStop(0, light); wax.addColorStop(.5, mid); wax.addColorStop(1, dark);
        ctx.fillStyle = wax; ctx.fill();
        if (!print || print.d.layers.some(l => l.kind === 'logo' && l.visible && l.opacity)) sealMark();
        ctx.restore();
      }
    }
    function envelopeBody() {
      const W = 250, H = 160, x = -W / 2, y = -H / 2;
      ctx.fillStyle = gradient(ctx, x, y, x + W, y + H, [[0, '#fbf6ec'], [1, '#e2d8c6']]);
      ctx.fillRect(x, y, W, H);
      // Airmail border: diagonal dashes cycling through the pack's colours.
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, W, H); ctx.rect(x + 9, y + 9, W - 18, H - 18); ctx.clip('evenodd');
      ctx.lineWidth = 7;
      for (let k = -12; k < 40; k++) { ctx.strokeStyle = hintHex(k % 5 < 0 ? k % 5 + 5 : k % 5); ctx.beginPath(); ctx.moveTo(x + k * 12, y + H + 10); ctx.lineTo(x + k * 12 + H + 20, y - 10); ctx.stroke(); }
      ctx.restore();
      ink(ctx);
      // Side and bottom folds.
      ctx.strokeStyle = '#00000014'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x + 9, y + H - 9); ctx.lineTo(0, 12); ctx.lineTo(x + W - 9, y + H - 9); ctx.stroke();
    }
    function renderEnvelope(t) {
      const crackT = ease(.06, .18, t), open = ease(currentType.separationStart, .42, t), rise = ease(.38, .58, t), fan = ease(.56, .82, t), away = ease(.52, .72, t);
      const W = 250, H = 160, top = -H / 2, drop = 16 + away * 60;
      ctx.save(); ctx.translate(0, drop); ctx.globalAlpha = 1 - away;
      ctx.beginPath(); ctx.ellipse(0, H / 2 + 8, W * .5, 9, 0, 0, Math.PI * 2); ctx.fillStyle = '#00000038'; ctx.filter = 'blur(6px)'; ctx.fill(); ctx.filter = 'none';
      // The flap folds from pointing down over the envelope to standing open behind it.
      const tipY = mix(top + 96 - (game?.p || 0)*19, top - 96, open), inside = tipY < top;
      const flap = () => {
        ctx.beginPath(); ctx.moveTo(-W / 2, top); ctx.lineTo(W / 2, top); ctx.lineTo(0, tipY); ctx.closePath();
        ctx.fillStyle = inside ? gradient(ctx, 0, top, 0, tipY, [[0, '#d9cdb8'], [1, '#efe6d6']]) : gradient(ctx, 0, top, 0, tipY, [[0, '#f7f0e2'], [1, '#e6dbc7']]);
        ctx.fill(); ctx.strokeStyle = '#00000020'; ctx.lineWidth = 1.2; ctx.stroke();
        if (print && !inside) { ctx.save(); ctx.clip(); ink(ctx); ctx.restore(); }
        if (!print && inside && packHints) {
          // The liner folds away with the paper. Leave a border of stock
          // along the cut edges of the flap.
          ctx.save(); ctx.translate(0,top); ctx.scale(1,(top-tipY)/96);
          ctx.beginPath(); ctx.moveTo(-112,0); ctx.lineTo(112,0); ctx.lineTo(0,-86); ctx.closePath(); ctx.clip();
          ctx.translate(0,-31); ctx.scale(1,.57); hintColors(ctx,61,107);
          press(ctx,0,0,31,'#ffffffaa','#0f122c88','#fff9d980');
          ctx.restore();
        }
        edgeCharge(ctx, -W * .43, mix(top, tipY, .14), 0, tipY);
        edgeCharge(ctx, 0, tipY, W * .43, mix(top, tipY, .14), 1);
      };
      if (inside) flap();
      // The ubus climb out of the opening, small, then spread into the reveal fan. They are drawn
      // before the envelope's panel, so the part still inside stays hidden behind it.
      if (rise) {
        ctx.save(); ctx.translate(0, -drop); ctx.globalAlpha = silhouetteReveal ? 1 : 1 - ease(.96, 1, t);
        if (print) ctx.scale(2/3,2/3);
        const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => Math.abs(b - (count - 1) / 2) - Math.abs(a - (count - 1) / 2));
        for (const i of order) {
          const slot = i - (count - 1) / 2;
          const x = mix(slot * 36, slot * 88, fan), y = mix(mix(40, -110, rise), -26 + Math.abs(slot) * 14, fan);
          ctx.save(); ctx.translate(x, y); ctx.scale(mix(.45, 1, fan), mix(.45, 1, fan));
          candy(0, 0, candyColors[i % 5], slot * .10 * fan, 104, i);
          ctx.restore();
        }
        ctx.restore();
      }
      envelopeBody();
      if (!inside) flap();
      if (game) {
        const pull = game.p, b=game.wax;
        const x = b.x, y = b.y-drop;
        const age = clamp((paintClock-game.splat)/360);
        const splat = Math.sin(3*Math.PI*age)*Math.exp(-age*3.8);
        ctx.save(); ctx.globalAlpha *= 1-ease(.18,.4,t);
        if (pull && !game.thrown) {
          ctx.beginPath(); ctx.moveTo(-25*(1-pull),tipY); ctx.lineTo(x,y); ctx.lineTo(25*(1-pull),tipY);
          ctx.fillStyle = '#f7ead8'; ctx.fill(); ctx.strokeStyle = '#6a332a66'; ctx.stroke();
        }
        if (pull && !game.thrown) arc(0,tipY,x,y);
        ctx.translate(x,y); ctx.rotate(-.3*pull+b.angle);
        ctx.scale(1+.22*pull+.42*splat,1-.24*Math.sin(pull*Math.PI)-.38*splat);
        ctx.shadowColor = '#0008'; ctx.shadowBlur = pull*12; ctx.shadowOffsetY = 10*pull;
        seal(0); ctx.restore();
      } else if (!inside || open < .55) {
        ctx.save(); ctx.globalAlpha *= 1 - ease(.18, .32, t); ctx.translate(0, mix(top + 92, top + 92 + 40, ease(.18, .32, t)));
        seal(crackT); ctx.restore();
      }
      ctx.restore();
    }

    // Each pleat takes length out of the print locally, leaving the
    // untouched art and both heat seals full size as the bottom moves up.
    function boosterFold(i) {
      const bend=clamp(game.p*9-i);
      return reduced.matches ? bend : Math.max(0,.32*bend+.68*game.folds[i].value);
    }
    function pleatedPrint(folds,skew,bow) {
      ensureSheet();
      sheetCtx.setTransform(2,0,0,2,600,360);
      sheetCtx.clearRect(-106,-157,212,314);
      ink(sheetCtx);
      sheetCtx.fillStyle=grainPattern;
      sheetCtx.fillRect(-105,-156,210,312);
      for (const side of [-1,1]) boosterSeal(sheetCtx,side);
      let y=-156;
      function strip(source, length, height) {
        ctx.drawImage(sheet,390,360+2*source,420,length*2,-105,y,210,height+.45);
        y+=height;
      }
      // Bend only the sealed margin, keeping the first fold fixed.
      if (Math.abs(bow)<.4) strip(-156,34,34);
      else {
        for (let x=-105;x<105;x+=3) {
          const offset=bow*(1-((x+1.5)/105)**2);
          ctx.drawImage(sheet,600+2*x,48,6,68,x,y+offset-.5,3.45,35-offset);
        }
        y+=34;
      }
      for (let i=7;i>=0;i--) {
        const fold=folds[i], src=95-i*31;
        const h=31-16*fold;
        const top=y, ridge=13-9*fold;
        strip(src,13,ridge);
        strip(src+13,18,h-ridge);
        if (!fold) continue;
        const x=47*Math.sin(i*4.5)+skew*34, dy=skew*3+Math.cos(i*3)*2;
        ctx.save(); ctx.globalAlpha*=clamp(fold);
        ctx.beginPath(); ctx.moveTo(-105,top+ridge-dy);
        ctx.lineTo(x,top+.7); ctx.lineTo(105,top+ridge+dy);
        ctx.lineTo(x*.4,y); ctx.closePath();
        ctx.fillStyle=gradient(ctx,0,top,0,y,[[0,'#fff9'],[ridge/h,'#fff2'],[ridge/h+.04,'#1a0b2980'],[1,'#16082700']]);
        ctx.fill(); ctx.restore();
      }
      strip(126,30,30);
    }
    // The heat seal bends with the mouth. Bake its ribs into the same print
    // as the folds so the two halves of each crimp stay in register.
    function boosterSeal(target,side) {
      target.save(); target.scale(1,side);
      target.fillStyle = gradient(target,0,126,0,156,[[0,'#0000'],[.24,'#0006'],[.32,'#fff5'],[.6,'#0003'],[1,'#fff4']]);
      target.fillRect(-105,126,210,30);
      for (let x=-104;x<105;x+=3) {
        target.fillStyle = '#fff4'; target.fillRect(x,136,1,20);
        target.fillStyle = '#0004'; target.fillRect(x+1,136,1,20);
      }
      target.restore();
    }

    function boosterLip(bow) {
      for (let i=0;i<=60;i++) {
        const x=-105+i*3.5;
        ctx.lineTo(x,-156+bow*(1-(x/105)**2)+(i%2)*3);
      }
    }

    function boosterLiner(open,bow) {
      ctx.save();
      ctx.beginPath();
      boosterLip(-34*open);
      ctx.lineTo(105,-151); ctx.quadraticCurveTo(0,-151+2*bow,-105,-151);
      ctx.closePath(); ctx.clip();
      ctx.fillStyle=gradient(ctx,-105,0,105,0,[[0,'#464763'],[.18,'#b4bbcd'],[.36,'#686c84'],[.7,'#29263d'],[.89,'#858fa8'],[1,'#252438']]);
      ctx.fillRect(-105,-200,210,80);
      ctx.beginPath(); boosterLip(-34*open);
      ctx.strokeStyle='#f6fcff'; ctx.lineWidth=3; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-105,-156);
      ctx.quadraticCurveTo(0,-156-41*open,105,-156);
      ctx.quadraticCurveTo(0,-156+2*bow+10,-105,-156);
      ctx.fillStyle=gradient(ctx,0,-156-22*open,0,-156+bow,[[0,'#514d66'],[.55,'#252136'],[1,'#151227']]);
      ctx.fill();
      ctx.restore();
    }

    // Guide each ubu from inside the crimp into the live simulation. Once
    // free, its position and spin come from the same body the player picks up.
    function looseUbus(t,mouth,free) {
      const unit=drawn.unit/drawn.wrapper;
      const wide=currentType.id==='starter';
      const shots=game?.shots || createPackToy.packShots(count,wide);
      ctx.save();
      if (!silhouetteReveal) ctx.globalAlpha*=1-ease(.96,1,progress);
      for (const b of shots) {
        if (free!==(t>=b.exit) || t<b.exit-.09) continue;
        const slot=b.index-(count-1)/2;
        const rise=clamp(1+(t-b.exit)/.09);
        const fan=game ? ease(currentType.separationStart,.94,progress) : ease(b.exit,.9,t);
        const x=mix(b.x*(wide ? 1 : .68+.32*rise),slot*(count===3 ? 165 : 88)*unit,fan);
        const y=mix(mix(mouth+56,b.y,rise),(-26+Math.abs(slot)*14)*unit,fan);
        const size=mix(b.r/104,unit,fan);
        // Turn the short way back to the fan after any number of full spins.
        const turn=slot*.1-b.angle;
        const angle=b.angle+Math.atan2(Math.sin(turn),Math.cos(turn))*fan;
        ctx.save(); ctx.translate(x,y); ctx.scale(size,size);
        candy(0,0,candyColors[b.index%5],angle,104,b.index);
        ctx.restore();
      }
      ctx.restore();
    }

    function renderBooster(t) {
      if (game && t<1) t=game.burst;
      // Finish the squeeze, spring the two lips apart and let the empty
      // wrapper recoil downwards. The player's pleats survive the release.
      const pop=ease(.13,.22,t), open=pop*(1+.14*(1-ease(.22,.31,t)))-.28*ease(.42,.66,t);
      const recoil=30*ease(.05,.135,t)+86*ease(.13,.285,t)-9*ease(.285,.36,t);
      // Fade the empty pouch before its lower crimp reaches the canvas edge.
      const floor=(1-drawn.y)*canvas.height/(drawn.wrapper*canvas.width);
      const fall=Math.max(0,Math.min(180,floor-160))*ease(.41,emptyAt.booster,t), fade=ease(.46,emptyAt.booster,t);
      if (fade===1) { looseUbus(t,recoil-156,true); return; }
      const squeeze=ease(game ? .05 : 0,.135,t);
      const folds=Array.from({length:8},(_,i) => mix(game ? boosterFold(i) : 0,1,squeeze)*(1-.18*pop));
      const pressure=folds.reduce((sum,value)=>sum+value,0)/8;
      const skew=pressure*Math.max(-1,Math.min(1,(game?.x || 0)/100))*(1-pop);
      const bottom=156-128*pressure, bow=22*open-3*pressure**3*(1-pop);
      function pouch() {
        ctx.save();
        ctx.globalAlpha*=1-fade;
        ctx.translate(0,recoil+fall-122);
        ctx.transform(1+.055*pressure-.095*pop,0,.1*skew,1,0,0);
        ctx.translate(0,122);
      }
      if (open) {
        pouch(); boosterLiner(open,bow); ctx.restore();
        looseUbus(t,recoil-156,false);
      }
      pouch();
      ctx.beginPath(); boosterLip(bow);
      for (let i=0;i<=60;i++) ctx.lineTo(105-i*3.5,bottom-(i%2)*3);
      ctx.closePath(); ctx.clip();
      if (pressure>.001) {
        pleatedPrint(folds,skew,bow);
        edgeCharge(ctx,-90,bottom-39,90,bottom-39,1);
      } else {
        ink(ctx);
        ctx.fillStyle=grainPattern; ctx.fillRect(-105,-156,210,312);
        for (const side of [-1,1]) boosterSeal(ctx,side);
      }
      edgeCharge(ctx,-96,-122,96,-122);
      ctx.fillStyle=gradient(ctx,84,0,105,0,[[0,'#0000'],[.45,'#fff3'],[1,'#0007']]);
      ctx.fillRect(84,-164,21,320);
      if (open) {
        ctx.beginPath(); boosterLip(bow);
        ctx.strokeStyle='#fff'; ctx.lineWidth=2.5; ctx.globalAlpha*=open*.85; ctx.stroke();
      }
      ctx.restore();
      if (open) looseUbus(t,recoil-156,true);
    }
    // The catalog and custom audio keep their original clocks. Interactive packs
    // finish promptly after the last gesture, regardless of their old wind-up.
    const duration = () => {
      const full = currentType?.duration || 3600;
      if (game?.burst && !game.action) return 560*100/(print?.d.speed || 100);
      const length = game ? (print?.clip ? full : 1480) / (1 - currentType.separationStart) : full;
      return length * 100 / (print?.d.speed || 100);
    };

    // Available pack types: randomly chosen when generated
    const PACK_TYPES = [
      { id: 'plastic', separationStart: .49, name: 'Plastic Cellophane', setup: setupPlastic, render: renderPlastic, duration: 3600, reveal: .59, end: .96 },
      { id: 'foil', separationStart: .08, name: 'Crinkly Foil', setup: setupFoil, render: renderFoil, duration: 3600, reveal: .18, end: .96 },
      { id: 'blob', separationStart: .10, name: 'Powdered Alloy', setup: setupBlob, render: renderBlob, duration: 4800, reveal: null, end: 1 },
      { id: 'gumball', separationStart: .34, name: 'Gumball Capsule', setup: setupGumball, render: renderGumball, duration: 3000, reveal: .46, end: .96 },
      { id: 'egg', separationStart: .02, name: 'Speckled Egg', setup: setupEgg, render: renderEgg, duration: 2600, reveal: .12, end: .96 },
      { id: 'gift', separationStart: .28, name: 'Gift Box', setup: setupGift, render: renderGift, duration: 3000, reveal: .38, end: .96 },
      { id: 'cookie', separationStart: .26, name: 'Fortune Cookie', setup: setupCookie, render: renderCookie, duration: 3200, reveal: .68, end: .96 },
      { id: 'envelope', separationStart: .18, name: 'Wax-Sealed Envelope', setup: setupEnvelope, render: renderEnvelope, duration: 3000, reveal: null, end: 1 },
      { id: 'booster', separationStart: .05, render: renderBooster, duration: 2600, reveal: null, end: 1 },
      { id: 'starter', separationStart: .05, name: 'Starter Pack', render: renderStarter, duration: 2600, reveal: null, end: 1, sound: 'foil' }
    ];

    function settlePending() {
      game?.end(false); game = null;
      const done = finish;
      finish = null;
      done?.();
    }

    function recolor(packTypeId, pick) {
      settlePending();
      tokenCache.clear();
      packHints = print = null;
      packCharge = 0;
      crypto.getRandomValues(chargeRolls);
      progress = 0;
      let index = pick ?? previousColor;
      while (pick === undefined && index === previousColor) index = crypto.getRandomValues(new Uint8Array(1))[0] & 31;
      previousColor = index; color = paletteColor(index); canvas.dataset.color = String(index);
      candyColors = Array.from({ length: 5 }, (_, i) => paletteColor((index + i * 7) & 31));

      if (packTypeId) {
        currentType = PACK_TYPES.find(t => t.id === packTypeId) || PACK_TYPES[0];
      } else {
        const roll = crypto.getRandomValues(new Uint32Array(1))[0];
        currentType = PACK_TYPES[roll % (PACK_TYPES.length - 2)]; // Starter packs are never dealt.
      }
      canvas.dataset.pack = currentType.id;
      currentType.setup?.();
      requestPaint();
    }

    function renderUbuTo(tCtx, hex, R) {
      // Natural ubu token drop shadow
      tCtx.shadowColor = '#00000055';
      tCtx.shadowBlur = Math.round(9 * (R / 176));
      tCtx.shadowOffsetX = 0;
      tCtx.shadowOffsetY = Math.round(8 * (R / 176));
      tCtx.beginPath(); tCtx.arc(0, 0, R, 0, Math.PI * 2); tCtx.fillStyle = hex; tCtx.fill();
      tCtx.shadowColor = 'transparent';

      // Keep the front flat; surface texture and face detail are clipped to the token circle.
      tCtx.save();
      tCtx.beginPath(); tCtx.arc(0, 0, R, 0, Math.PI * 2); tCtx.clip();

      // Subtle directional diffuse light field matching ubu-render matte
      const diffuse = tCtx.createLinearGradient(-R, -R, R, R);
      diffuse.addColorStop(0, 'rgba(255, 255, 255, 0.12)');
      diffuse.addColorStop(0.5, 'rgba(255, 255, 255, 0.02)');
      diffuse.addColorStop(1, 'rgba(0, 0, 0, 0.07)');
      tCtx.fillStyle = diffuse;
      tCtx.fillRect(-R, -R, R * 2, R * 2);

      // Fine matte surface grain
      if (grainPattern) {
        tCtx.fillStyle = grainPattern;
        tCtx.fillRect(-R, -R, R * 2, R * 2);
      }

      // Brand placeholder oomark face
      if (mark.complete && mark.naturalWidth) {
        const face = (practice || currentType?.lab) && paleBackground(hex) ? darkEyedMark(mark) : mark;
        const faceSize = R * (136 / 104);
        // Rose is exactly the brand bar color. Give the bar a fine keyline
        // on the printed token without changing the SVG or its proportions.
        if ((practice || currentType?.lab) && hex.toLowerCase()==='#ff7197') {
          tCtx.fillStyle='#762844';
          tCtx.fillRect(-.36*R,.18*R,.72*R,.285*R);
        }
        tCtx.drawImage(face, -faceSize / 2, -faceSize / 2, faceSize, faceSize);
      }

      // Narrow perimeter rolled edge overlay (94% to 100% of radius)
      const ox = R * (-2 / 176), oy = R * (-4 / 176), edgeR = R * (180 / 176);
      const edge = tCtx.createRadialGradient(ox, oy, 0, ox, oy, edgeR);
      edge.addColorStop(0, 'rgba(0, 0, 0, 0)');
      edge.addColorStop(0.94, 'rgba(0, 0, 0, 0)');
      edge.addColorStop(0.98, 'rgba(0, 0, 0, 0.13)');
      edge.addColorStop(1, 'rgba(0, 0, 0, 0.32)');
      tCtx.fillStyle = edge;
      tCtx.fillRect(-R, -R, R * 2, R * 2);

      tCtx.restore();

      // Token rim stroke
      const rim = tCtx.createLinearGradient(-R, -R, R, R);
      rim.addColorStop(0, 'rgba(255, 255, 255, 0.44)');
      rim.addColorStop(0.4, 'rgba(255, 255, 255, 0.07)');
      rim.addColorStop(0.65, 'rgba(0, 0, 0, 0.06)');
      rim.addColorStop(1, 'rgba(0, 0, 0, 0.28)');
      tCtx.strokeStyle = rim;
      tCtx.lineWidth = Math.max(1, R * (3 / 176));
      tCtx.beginPath();
      tCtx.arc(0, 0, R * (174.5 / 176), 0, Math.PI * 2);
      tCtx.stroke();
    }

    function renderSilhouetteTo(tCtx, R) {
      tCtx.shadowColor = '#00000088';
      tCtx.shadowBlur = Math.round(12 * (R / 176));
      tCtx.shadowOffsetX = 0;
      tCtx.shadowOffsetY = Math.round(8 * (R / 176));
      tCtx.beginPath(); tCtx.arc(0, 0, R, 0, Math.PI * 2); tCtx.fillStyle = '#0b0e15'; tCtx.fill();
      tCtx.shadowColor = 'transparent';
      const rim = tCtx.createLinearGradient(0, -R, 0, R);
      rim.addColorStop(0, 'rgba(255, 240, 214, 0.42)');
      rim.addColorStop(0.55, 'rgba(255, 240, 214, 0.10)');
      rim.addColorStop(1, 'rgba(0, 0, 0, 0.45)');
      tCtx.strokeStyle = rim;
      tCtx.lineWidth = Math.max(1.2, R * (3.4 / 176));
      tCtx.beginPath();
      tCtx.arc(0, 0, R * (174.5 / 176), 0, Math.PI * 2);
      tCtx.stroke();
    }

    function getToken(hex, R, silhouette = false) {
      const hasMark = silhouette || Boolean(mark.complete && mark.naturalWidth);
      const key = silhouette ? `sil:${R}` : `${hex}:${R}`;
      let cached = tokenCache.get(key);
      if (cached && cached.hasMark === hasMark) return cached;
      const halfSize = Math.ceil(R * 1.35);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = halfSize * 4;
      const tCtx = canvas.getContext('2d');
      tCtx.setTransform(2, 0, 0, 2, halfSize * 2, halfSize * 2);
      if (silhouette) renderSilhouetteTo(tCtx, R);
      else renderUbuTo(tCtx, hex, R);
      cached = { canvas, halfSize, hasMark };
      tokenCache.set(key, cached);
      return cached;
    }

    function candy(x, y, hex, angle, R = 104, index, printed = false) {
      if (sampleFaces[index]) {
        ctx.save(); ctx.translate(x,y); ctx.rotate(angle);
        ctx.drawImage(sampleFaces[index],-R,-R,R*2,R*2); ctx.restore(); return;
      }
      const token = getToken(hex, R, silhouetteReveal && !practice && !printed);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.drawImage(token.canvas, -token.halfSize, -token.halfSize, token.halfSize * 2, token.halfSize * 2);
      ctx.restore();
    }

    let fanDrawn = false;
    function paint(now) {
      frame = 0;
      paintClock = reduced.matches ? 1200 : now;
      const follow = 1 - Math.exp(-Math.min(64, now - lastPaint) / 85);
      lastPaint = now;
      pointer = mix(pointer, aimX, follow); pointerY = mix(pointerY, aimY, follow);
      const settling = Math.abs(pointer - aimX) + Math.abs(pointerY - aimY) > .001;
      if (!settling) { pointer = aimX; pointerY = aimY; }
      if (finish) progress = clamp((now - started) / duration());
      const poster = print && !across; // A printed pack by itself is as big as its canvas has room for.
      const host = !poster && canvas.offsetParent === canvas.parentElement && canvas.parentElement?.clientWidth > 0 && canvas.parentElement?.clientHeight > 0
        ? canvas.parentElement
        : null;
      const dpr = Math.min(devicePixelRatio || 1, 2), width = snapshot ? 1024 : Math.round(canvas.clientWidth * dpr), height = snapshot ? 1024 : Math.round(canvas.clientHeight * dpr);
      if (!width || !height) {
        if (!finish) {
          aimX = aimY = pointer = pointerY = 0;
        } else if (progress < 1) {
          requestPaint();
        } else {
          const done = finish; finish = null; done();
        }
        return;
      }
      if (game?.action) game.tick(now);
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      else if (fanDrawn && finish && progress >= .94 && progress < 1) {
        // The fan is stationary and the foil has vanished. Keep the last pixels until handoff.
        requestPaint();
        return;
      }
      fanDrawn = finish && !print && silhouetteReveal && currentType?.id === 'starter' && progress >= .94;
      ctx.resetTransform(); ctx.clearRect(0, 0, width, height);
      // Centre on the button the canvas is in, even when it runs over its edges to give the opening's pieces room.
      const scale = poster ? Math.min(width / (print.d.shape === 'starter' ? 600 : 400),height / 400) : (host ? host.clientWidth * dpr : width) / (across ?? 600);
      const originX = host ? (host.clientWidth * .5 - canvas.offsetLeft) * dpr : width / 2;
      const middle = print || across ? .5 : .46, originY = host ? (host.clientHeight * middle - canvas.offsetTop) * dpr : height * middle;
      ctx.setTransform(scale, 0, 0, scale, originX, originY);
      drawn = { x: originX / width, y: originY / height, wrapper: scale / width, unit: scale / width * (poster && print.d.shape !== 'starter' ? 2 / 3 : 1) };

      const revealStart = currentType?.reveal ?? null;
      if (print) {
        const d = print.d;
        const opening=game?.burst ? mix(game.burst,1,progress) : progress;
        if (!opening && (d.glow || d.shadow)) {
          const light = ctx.createRadialGradient(0,0,8,0,0,192);
          light.addColorStop(0,d.fxColor); light.addColorStop(1,d.fxColor + '00');
          ctx.save(); ctx.globalAlpha = d.glow/100; ctx.fillStyle = light; ctx.fillRect(-192,-192,384,384);
          ctx.globalAlpha = d.shadow/100; ctx.fillStyle = '#000'; ctx.filter = 'blur(10px)';
          if (game?.folds) ctx.globalAlpha*=1-.75*game.p;
          ctx.beginPath(); ctx.ellipse(0,print.h/2+9,print.w*.44,9,0,0,Math.PI*2); ctx.fill(); ctx.restore();
        }
        ubuPrint.particles(ctx,d,(opening-.12)/.8);
      }
      if (revealStart !== null && progress > revealStart) {
        const reveal = ease(revealStart, revealStart + .14, progress);
        const fan = ease(.36, .78, progress);
        ctx.save();
        if (poster && print.d.shape !== 'starter') ctx.scale(2/3,2/3);
        ctx.globalAlpha = silhouetteReveal ? reveal : reveal * (1 - ease(.96, 1, progress));
        const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => Math.abs(b - (count - 1) / 2) - Math.abs(a - (count - 1) / 2));
        for (const i of order) {
          const slot = i - (count - 1) / 2;
          candy(slot * (count === 3 ? 165 : 88) * fan, -26 * fan + Math.abs(slot) * 14 * fan, candyColors[i % 5], slot * .10 * fan, 104, i);
        }
        ctx.restore();
      }
      if (currentType && (progress < currentType.end || currentType.reveal === null)) {
        ctx.save();
        // Modest foreshortening plus surface parallax and moving light imply
        // volume without a 3D dependency or transforming the interaction target.
        const hum = packCharge >= 4 && !reduced.matches && progress === 0 && currentType.id !== 'pucks' ? (packCharge - 3) * .55 : 0;
        ctx.translate(pointer * 4 + (hum ? Math.sin(paintClock * .09) * hum : 0), pointerY * 3 + (hum ? Math.cos(paintClock * .11) * hum * .75 : 0));
        ctx.transform(Math.cos(pointer * .22), pointer * pointerY * .035, -pointer * pointerY * .025, Math.cos(pointerY * .20), 0, 0);
        ctx.rotate(pointer * .025);
        currentType.render(progress);
        if (game && packCharge && !reduced.matches && !(currentType.id === 'pucks' && game.ready)
          && (game.drag || now - game.hit < 240)) {
          const x = game.x, y = game.y;
          ctx.globalAlpha *= game.drag ? 1 : clamp(1 - (now - game.hit) / 240);
          arc(x * .38 - 30, y * .5, x, y);
          if (packCharge >= 3) arc(x * .45 + 48, y * .55 - 16, x, y, 1);
        }
        ctx.restore();
      }
      if (settling || (packCharge > 0 && !reduced.matches && progress < (currentType?.end ?? 1))) requestPaint();
      if (finish) {
        if (progress < 1) requestPaint();
        else { const done = finish; finish = null; done(); }
      }
    }

    function requestPaint() {
      if (preview) previewDirty = true;
      else if (!frame) frame = requestAnimationFrame(paint);
    }

    if (!preview) {
      canvas.parentElement.addEventListener('pointermove', event => {
        if (print && canvas.id === 'pack-preview') return;
        if (reduced.matches || event.pointerType === 'touch' || finish || game) return;
        const box = canvas.parentElement.getBoundingClientRect ? canvas.parentElement : canvas;
        const r = box.getBoundingClientRect();
        if (!(r.width > 0) || !(r.height > 0)) return;
        aimX = clamp((event.clientX - r.left) / r.width) * 2 - 1;
        aimY = clamp((event.clientY - r.top) / r.height) * 2 - 1;
        requestPaint();
      });
      canvas.parentElement.addEventListener('pointerleave', () => { aimX = aimY = 0; requestPaint(); });
      // In time for the frame that has the new size, which would show the old picture stretched.
      new ResizeObserver(() => { cancelAnimationFrame(frame); paint(performance.now()); }).observe(canvas);
      reduced.addEventListener('change', () => {
        aimX = aimY = pointer = pointerY = 0;
        if (reduced.matches) {
          game?.end();
          if (finish) started = performance.now() - duration();
        }
        requestPaint();
      });
    }

    recolor();

    return {
      get durationMs() { return duration(); },
      previewFrame(time, openTime, taps, still) {
        silhouetteReveal = true;
        const next = still && openTime > 0 ? 1 : clamp(openTime / duration());
        const dpr = Math.min(devicePixelRatio || 1, 2);
        const resized = canvas.width !== Math.round(canvas.clientWidth * dpr) || canvas.height !== Math.round(canvas.clientHeight * dpr);
        const idleCharge = packCharge && !still && next < currentType.end;
        if (!previewDirty && !resized && !idleCharge && next === progress && !taps) return;
        progress = next;
        if (eggTaps !== taps) knockAt = time;
        eggTaps = taps;
        paint(still ? 1200 : time);
        previewDirty = false;
      },
      setPrint(prepared, amount) {
        generation++;
        soundSource?.stop(); soundSource = null;
        if (print?.d.shape !== prepared.d.shape) recolor(prepared.d.shape);
        else {
          settlePending(); progress = 0; eggTaps = 0; knockAt = -1e9;
        }
        print = prepared;
        count = amount;
        color = print.d.base;
        candyColors = print.sampleColors || [color,print.d.accent,color,print.d.accent,color];
        packHints = candyColors.map(background => ({background}));
        blobColors = candyColors.map(hex => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)));
        if (print.clip && !preview) ubuAudio.prepareClip(print.clip);
        requestPaint();
      },
      snapshot() {
        snapshot = true; pointer = pointerY = aimX = aimY = progress = 0;
        paint(1200); snapshot = false;
      },
      async play(amount = 5, models = [], options = {}) {
        const ticket = generation;
        count = amount; aimX = aimY = pointer = pointerY = 0;
        silhouetteReveal = Boolean(options?.silhouette);
        practice = Boolean(options.practice);
        sampleFaces = options?.sampleFaces || [];
        if (reduced.matches && !options.practice) return;
        if (!print && currentType?.id === 'starter' && models.length) candyColors = models.map(model => model.attributes.background.hex);
        if (currentType?.id === 'blob' && !silhouetteReveal) blobFaces = sampleFaces.length ? sampleFaces : await prepareBlobFaces(models);
        if (generation !== ticket) return;
        await playGame(options);
        if (generation !== ticket) return;
        if (reduced.matches) { progress = 1; requestPaint(); return; }
        const custom = !game.burst && print?.clip && await ubuAudio.prepareClip(print.clip);
        if (generation !== ticket) return;
        // The player did the wind-up. Continue straight into the release.
        progress = currentType.separationStart;
        started = performance.now() - progress * duration(); fanDrawn = false;
        if (!game.burst) openingSound(custom,progress,duration()/1000);
        return new Promise(resolve => { finish = resolve; requestPaint(); });
      },
      get action() { return game?.action; },
      get onRink() { return currentType?.id === 'pucks' && game?.ready; },
      get hint() { return game?.hint; },
      tap(allowReveal=true) { if (game?.action) game.tap(allowReveal); },
      reset(newColor = false, packTypeId) {
        generation++; soundSource?.stop(); soundSource = null;
        settlePending();
        progress = 0; count = 5; eggTaps = 0; silhouetteReveal = false; sampleFaces = [];
        if (newColor) recolor(packTypeId);
        else requestPaint();
      },
      setType(packTypeId) { recolor(packTypeId); },
      // Its colour is picked at random unless it is given, and returned.
      setStarter(label, pick, hints) {
        starterLabel = label;
        recolor('starter', pick);
        if (hints) {
          packHints = hints;
          candyColors = hints.map(hint => hint.background);
        }
        return previousColor;
      },
      setHints(packTypeId, hints, charge = 0, design) {
        const wrappers = globalThis.ubuPackWrappers;
        if (wrappers && Object.hasOwn(wrappers.rules, packTypeId)) {
          settlePending();
          tokenCache.clear();
          print = null;
          progress = 0;
          canvas.dataset.pack = packTypeId;
          const lab = wrappers.createModel(packTypeId, () => packCharge, hints, design, projectRink);
          currentType = { id:packTypeId, lab, separationStart:.04, reveal:.19, end:.59,
            render(t) {
              lab.draw(ctx,paintClock,packCharge,arc,ease(.04,.56,t),candy,hintColors);
            }
          };
        } else recolor(packTypeId);
        packHints = hints;
        packCharge = Math.max(0, Math.min(5, Math.trunc(charge) || 0));
        canvas.dataset.charge = String(packCharge);
        candyColors = hints.map(hint => hint.background);
        color = candyColors[0];
        blobColors = candyColors.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
        requestPaint();
      },
      setCharge(charge = 0) {
        packCharge = Math.max(0, Math.min(5, Math.trunc(charge) || 0));
        canvas.dataset.charge = String(packCharge);
        requestPaint();
      },
      // Where on the page the ubus of an opened pack are, in pixels.
      ubusOut(amount = count) {
        const box = canvas.getBoundingClientRect(), unit = drawn.unit * box.width, isBlob = currentType?.id === 'blob';
        return Array.from({ length: amount }, (_, i) => {
          const slot = i - (amount - 1) / 2, x = slot * (isBlob ? 104 : amount === 3 && (!print || currentType.id !== 'envelope') ? 165 : 88), y = isBlob ? 0 : -26 + Math.abs(slot) * 14;
          return { x: box.x + drawn.x * box.width + x * unit, y: box.y + drawn.y * box.height + y * unit, size: (isBlob ? 84 : 208) * unit };
        });
      },
      getType() { return currentType ? currentType.id : null; }
    };
  }

  createPackScene.makeElectricArcs = makeElectricArcs;
  createPackScene.art = {printFace,candyFace,player,press,looks};
  createPackScene.games = games;
  createPackScene.types = ['plastic', 'foil', 'blob', 'gumball', 'egg', 'gift', 'cookie', 'envelope'];
  globalThis.createPackScene = createPackScene;
})();
