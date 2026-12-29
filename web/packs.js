'use strict';
// The same pack scene as the Mint, with a local palette and placeholder tokens.
// No account, API or imports from the issuance / collection client.
(async () => {
  const $ = id => document.getElementById(id);
  const { rules, dealStickers, loadSkaters } = ubuPackWrappers;
  const games = { ...createPackScene.games, ...rules };
  $('sets').querySelector('span').textContent = Object.keys(rules).length;
  const toy = $('toy'), key = $('do'), light = $('light');
  const scene = createPackScene(toy.firstElementChild, { across: 320, rinkView });
  // Practice has no persistent game stage. Supply its ice here, behind the
  // wrapper's discs, with the same Standard geometry as the Mint.
  const rink = ububallRink.STANDARD_SHOWN, theme = ububallRink.themeColors(), logo = document.querySelector('header img');
  function rinkView(t, unit, ctx) {
    const w = Math.max(1, Math.min(615, $('space').clientWidth / unit - 8));
    const h = Math.max(1, Math.min(516, $('space').clientHeight / unit - 8));
    const tall = h > w * 1.07;
    const fit = Math.min((tall ? h : w) / rink.frame.w, (tall ? w : h) / rink.frame.h);
    const scale = 1 + (fit - 1) * t, rotation = tall ? -Math.PI * t / 2 : 0;
    ctx.save();
    ctx.rotate(rotation); ctx.scale(scale, scale); ctx.translate(-rink.cx, -rink.cy);
    ctx.globalAlpha *= Math.min(1, t * 2.5);
    ububallRink.drawRinkSurface(ctx, rink, theme, logo);
    ctx.restore();
    return { scale, rotation };
  }
  const palette = [3, 21, 13, 26, 5];
  // Keep each wrapper's current colors until the player presses Again.
  const samples = {
    bubblewrap:[19,13,26,20,14], ice:[14,9,17,13,20], zipper:[9,13,18,12,6],
    tin:[5,3,25,26,2], yarn:[23,3,26,21,0], bag:[23,20,18,21,26],
    chocolate:[2,5,24,26,1], spring:[5,3,26,25,0], peanuts:[4,10,0,3,28],
    starter:[5,3,4,2,28],booster:[18,20,21,26,3]
  };
  // Practice has its own print. Use the same plate for the crinkles and
  // popping seal as a real edition, without adding art to anyone's design.
  async function makeBooster(colors) {
    const logo = document.querySelector('header img');
    const [print] = await Promise.all([
      ubuPrint.prepare(ubuPackDesign.defaults(), '', colors.map(i=>ubu.PALETTE[i][1])),
      logo.decode(), document.fonts.load('italic 800 32px "Uburoom Sans"')
    ]);
    const { plate, w, h, sampleColors } = print;
    const g = plate.getContext('2d');
    g.save(); g.setTransform(plate.width/w,0,0,plate.height/h,0,0);
    ububallMould.halftone(g,w,h,.48,ububallMould.DOTS);
    g.save(); g.translate(w/2,75); g.rotate(-.085);
    g.fillStyle = '#16162f';
    g.beginPath(); g.roundRect(-95,-34,190,68,13); g.fill();
    const logoHeight = 166 * logo.naturalHeight / logo.naturalWidth;
    g.drawImage(logo,-83,-logoHeight/2,166,logoHeight);
    g.restore();
    const lineup = [[36,143,28,-.35],[170,131,28,.22],[50,190,33,-.22],[164,182,33,.3],[103,156,46,-.08]];
    const { player, looks } = createPackScene.art;
    for (const [i,[x,y,r,a]] of lineup.entries()) {
      g.fillStyle = '#fff7e2';
      g.beginPath(); g.arc(x,y,r+4,0,7); g.fill();
      player(g,x,y,r,sampleColors[i],looks[i],a);
    }
    ububallMould.lettering(g,'Faceoff',w/2,247,36,{ width:177, tilt:-5 });
    g.restore();
    return print;
  }
  let booster = await makeBooster(samples.booster);
  // The sheet and picker get independent physics but share the same print.
  const designs = { stickers: dealStickers() };
  let artwork;
  const refreshIcon = new Map();
  const query = new URLSearchParams(location.search);
  let type = Object.hasOwn(games, query.get('pack')) ? query.get('pack') : 'egg';
  let charge = Math.min(5, Math.max(0, Math.trunc(Number(query.get('charge')) || 0)));
  let run = 0, ready = false, activeSet;
  const sets = {
    original:{last:'egg'},
    new:{last:'bubblewrap'}
  };
  function dress(pack, id) {
    const offset = Object.keys(games).indexOf(id);
    const hand = samples[id] || palette.map((_,i) => palette[(i + offset) % palette.length]);
    const hints = hand.map(i => ({ background: ubu.PALETTE[i][1] }));
    if (id === 'booster') pack.setPrint(booster, 5);
    else if (id === 'starter') pack.setStarter('Bonus Pack', 5, hints);
    else pack.setHints(id, hints, 0, designs[id]);
  }
  async function again() {
    const id = type, ticket = run;
    const previous = samples[id] || palette;
    const pool = ubu.PALETTE.map((_,i) => i);
    const draw = () => pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    const next = palette.map(draw);
    // Even a reshuffle of the same five must give a new combination.
    if (next.every(i => previous.includes(i))) next[0] = draw();
    if (id === 'booster') {
      key.disabled = true;
      const print = await makeBooster(next);
      if (ticket !== run) return;
      booster = print;
    }
    if (id === 'stickers') designs.stickers = dealStickers();
    samples[id] = next;
    refreshIcon.get(id)();
    start(id);
  }
  function lights() {
    const w = light.clientWidth, h = light.clientHeight, scale = Math.min(devicePixelRatio, 2);
    const r = Math.min(w, h * 1.2) * .78;
    light.width = w * scale; light.height = h * scale;
    const ctx = light.getContext('2d');
    ctx.scale(scale, scale);
    ububallMint.paintLights(ctx, { w, h, u: Math.max(.68, r / 500), lamp: -24 },
      [{ x: w/2, y: h*.46, r, alpha: 1, glow: !!charge, color: charge ? '#0066ff' : '#ffecd2' }]);
  }
  function controls() {
    toy.classList.toggle('out', !scene.action);
    $('practice').classList.toggle('on-rink', Boolean(scene.action && scene.onRink));
    toy.setAttribute('aria-label', scene.hint || games[type].name);
    key.disabled = !scene.action && !ready;
    $('fidget').hidden = !scene.action;
    key.textContent = ready ? 'Again' : scene.action || 'Opening';
    $('hint').textContent = ready ? 'Try again with new colors' : scene.action ? scene.hint : '';
  }
  async function start(id) {
    type = id;
    const set = rules[id] ? 'new' : 'original';
    if(set==='new')artwork ||= loadSkaters().then(()=>{
      for(const name of Object.keys(rules))refreshIcon.get(name)();
      if(rules[type])scene.setCharge(charge);
    });
    if (activeSet !== set) {
      activeSet = set;
      $('choices').dataset.set = set;
      for (const b of $('choices').children) b.hidden = b.dataset.set !== set;
      for (const b of $('sets').children) b.setAttribute('aria-pressed', b.value === set);
    }
    sets[set].last = id;
    query.set('pack',id);
    history.replaceState(null,'','?'+query);
    const current = ++run;
    ready = false;
    scene.reset();
    dress(scene, type);
    scene.setCharge(charge);
    $('wrapper').textContent = games[type].name;
    toy.classList.toggle('wide', type === 'starter' || type === 'plastic');
    toy.classList.toggle('on-ice', type === 'pucks');
    for (const b of $('choices').children) b.setAttribute('aria-pressed', b.value === type);
    const done = scene.play(type === 'starter' ? 3 : 5, [], { key, fidget: $('fidget'), onAction: controls, silhouette: true, practice: true });
    controls();
    await done;
    if (run === current) { ready = true; controls(); }
  }
  function power(n) {
    charge = n;
    scene.setCharge(n);
    for (const b of $('power').querySelectorAll('button')) b.setAttribute('aria-pressed', +b.value === n);
    lights();
  }
  for (const b of $('sets').children) b.onclick = () => start(sets[b.value].last);
  // Some touch browsers omit the next compatibility click after a long drag.
  // Handle a release over the same control once, leaving keyboard clicks intact.
  function chooseByTouch(event) {
    if (!event.cancelable || event.touches.length) return;
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    event.preventDefault();
    const { clientX, clientY } = event.changedTouches[0];
    if (!button.contains(document.elementFromPoint(clientX, clientY))) return;
    // Preserve the click count so the orange key can suppress the release
    // after a hold, even when the label changed to Reveal under the finger.
    button.dispatchEvent(new MouseEvent('click', { bubbles:true, cancelable:true, detail:1, clientX, clientY }));
  }
  for (const id of ['choices','fidget','sets','power','do']) {
    $(id).addEventListener('touchend', chooseByTouch, { passive: false });
  }
  for (const [id, { name }] of Object.entries(games)) {
    const b = document.createElement('button'), c = document.createElement('canvas'), label = document.createElement('span');
    label.textContent = name; b.value = id; b.title = name; b.setAttribute('aria-label', name);
    b.dataset.set = rules[id] ? 'new' : 'original';
    b.append(c, label); $('choices').append(b);
    const icon = createPackScene(c, { preview: true, across: id === 'starter' ? 550 : id === 'plastic' ? 460 : id === 'booster' ? 346 : 282 });
    dress(icon,id);
    const draw = () => { if (!b.hidden) icon.previewFrame(1200, 0, 0, true); };
    refreshIcon.set(id, () => { dress(icon,id); draw(); });
    // Resizing a canvas changes its intrinsic size. Let the picker finish
    // switching layouts on rotation before updating the thumbnail buffer.
    new ResizeObserver(() => requestAnimationFrame(draw)).observe(c);
    window.addEventListener('load', draw, { once: true });
    b.onclick = () => start(id);
  }
  for (let i=0; i<=5; i++) {
    const b = document.createElement('button');
    b.value = i; b.textContent = i || 'Off';
    b.onclick = () => power(i);
    $('power').append(b);
  }
  new ResizeObserver(lights).observe(light);
  toy.onclick = event => { if (!event.detail) scene.tap(false); };
  key.onclick = () => ready ? again() : scene.tap();
  power(charge);
  start(type);
})();
