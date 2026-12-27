'use strict';
// The same trading card for the Mint, Collection and the Special Edition studio.
globalThis.ubuCard = (() => {
  const motionOff = () => document.documentElement.hasAttribute('data-reduced') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  function isMaterialItem(item) {
    if (item?.model?.edition?.front) return false;
    const attrs = item?.model?.attributes;
    return Boolean(attrs && Object.values(attrs).some(a => Boolean(a?.texture)));
  }
  function makeMaterialSparkles(className, count = 3) {
    const wrap = document.createElement('span');
    wrap.className = className;
    wrap.setAttribute('aria-hidden', 'true');
    for (let s = 0; s < count; s++) {
      const slot = document.createElement('i');
      slot.append(gameUi.icon('sparkles'));
      wrap.append(slot);
    }
    return wrap;
  }

  function editionNumber(e) { return e.supply ? e.number + '/' + e.supply : '#' + e.number; }
  // Short dances a clicked ubu performs, picked at random.
  // Every pose uses the same transform functions, so rotations interpolate by angle (a full
  // turn really turns) instead of blending as matrices along the shortest path.
  const pose = ({ x = 0, y = 0, rx = 0, ry = 0, r = 0, sx = 1, sy = sx } = {}, offset) => ({
    transform: `translate(${x}%, ${y}%) rotateX(${rx}deg) rotateY(${ry}deg) rotate(${r}deg) scale(${sx}, ${sy})`,
    ...(offset === undefined ? {} : { offset })
  });
  const UBU_DANCES = [
    // Wiggle: quick side-to-side tilts that settle.
    { duration: 900, frames: [0, -14, 12, -10, 7, -3, 0].map(r => pose({ r })) },
    // Hop: crouch, leap with a stretch and a lean, then land with a squash.
    { duration: 1000, frames: [
      pose(), pose({ y: 4, sx: 1.12, sy: .86 }, .15), pose({ y: -16, sx: .92, sy: 1.1 }, .4),
      pose({ y: -18, r: 6 }, .5), pose({ y: 3, sx: 1.1, sy: .88 }, .75), pose()
    ] },
    // Shimmy: fast shakes that lean and fade out.
    { duration: 850, frames: [pose(), ...[-1, 1, -1, 1, -1, 1, -1, 1].map((side, i) => pose({ x: side * (6 - i * .6), r: side * 4 })), pose()] },
    // Sway: leans in 3D one way, then the other, then nods.
    { duration: 1300, frames: [pose(), pose({ ry: -28, r: -6 }), pose({ ry: 28, r: 6 }), pose({ rx: 22 }), pose({ rx: -12 }), pose()] },
    // Twirl: a full spin in the air and a bouncy landing.
    { duration: 1000, frames: [pose(), pose({ y: -10, r: 180, sx: 1.06 }), pose({ r: 360, sx: 1.08, sy: .92 }, .8), pose({ r: 360 })] },
    // Flip: hops and turns right round, showing its stamped back on the way.
    { duration: 1300, frames: [pose(), pose({ y: -12, ry: 180 }, .5), pose({ ry: 360, sx: 1.06, sy: .94 }, .85), pose({ ry: 360 })] },
    // Coin toss: crouches, then tumbles end over end twice in the air.
    { duration: 1500, frames: [
      pose(), pose({ y: 4, sx: 1.1, sy: .9 }, .12), pose({ y: -26, rx: 360 }, .5),
      pose({ rx: 720, sx: 1.1, sy: .9 }, .85), pose({ rx: 720 })
    ] },
    // Peek: turns its back, wobbles there a moment, then turns to face you again.
    { duration: 2000, frames: [
      pose(), pose({ ry: 180 }, .35), pose({ ry: 180, r: -8 }, .5), pose({ ry: 180, r: 8 }, .62),
      pose({ ry: 180 }, .72), pose({ ry: 360 })
    ] }
  ];
  // Engraves the base fanfare melody on a five-line staff. Units are staff spaces; y 0 is the top line.
  function fanfareStaff(parsed) {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    const add = (tag, attrs, parent = svg) => {
      const el = document.createElementNS(NS, tag);
      for (const key in attrs) el.setAttribute(key, attrs[key]);
      parent.append(el); return el;
    };
    const notes = parsed.notes, LETTER = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
    const diatonic = midi => Math.floor(midi / 12) * 7 + LETTER[midi % 12];
    const steps = notes.filter(n => !n.isRest).map(n => diatonic(n.midi));
    // Prefer an unmarked clef; fall back to octave clefs so no note needs more than two ledger lines.
    const clefs = [['treble', 37, 0], ['bass', 25, 0], ['treble', 44, 1], ['bass', 18, -1], ['treble', 51, 2], ['bass', 11, -2]];
    const excess = ([, bottom]) => Math.max(0, ...steps.map(s => Math.abs(4 - (s - bottom) / 2 - 2) - 4));
    const [clef, bottom, octave] = clefs.find(c => excess(c) === 0) || clefs.reduce((a, b) => excess(b) < excess(a) ? b : a);
    const yOf = midi => 4 - (diatonic(midi) - bottom) / 2;
    const ink = { fill: 'currentColor' }, line = w => ({ stroke: 'currentColor', 'stroke-width': w, fill: 'none' });

    if (clef === 'treble') {
      add('path', { d: 'M1.65 3.1C1.2 3.05 1.15 2.45 1.6 2.4C2.2 2.35 2.35 3.35 1.75 3.65C1.1 3.95 .45 3.45 .6 2.75C.75 2.05 1.65 1.6 2 1C2.35 .35 2.2 -.75 1.85 -.8C1.4 -.85 1.2 .2 1.4 1.2L1.95 4.8C2.05 5.35 1.6 5.65 1.25 5.45', ...line(.22), 'stroke-linecap': 'round' });
      add('circle', { cx: 1.3, cy: 5.25, r: .26, ...ink });
    } else {
      add('path', { d: 'M.55 1.15C.6 .25 2.05 .15 2.1 1.25C2.15 2.35 1.25 3.25 .35 3.8', ...line(.26), 'stroke-linecap': 'round' });
      add('circle', { cx: .7, cy: 1.15, r: .32, ...ink });
      for (const cy of [.55, 1.45]) add('circle', { cx: 2.6, cy, r: .15, ...ink });
    }
    if (octave) {
      const mark = add('text', { x: 1.5, y: octave > 0 ? -1.4 : 6.9, 'text-anchor': 'middle', 'font-size': 1.3, ...ink });
      mark.textContent = Math.abs(octave) === 2 ? '15' : '8';
    }

    // Beam eighths and sixteenths that fall within the same beat.
    let x = 3.6, beat = 0;
    const accidentals = new Map(), placed = notes.map(note => {
      const start = beat; beat += note.beats;
      const item = { note, start, group: !note.isRest && note.beats < 1 && Math.floor(start) === Math.ceil(beat - 1e-9) - 1 ? Math.floor(start) : null };
      if (!note.isRest) {
        const sharp = note.name.includes('#'), step = diatonic(note.midi), was = accidentals.get(step) || false;
        if (sharp !== was) { item.accidental = sharp ? 'sharp' : 'natural'; accidentals.set(step, sharp); x += 1.1; }
        item.y = yOf(note.midi);
      }
      item.x = x + .7; x += 1.6 + note.beats * 2;
      return item;
    });
    const groups = [];
    for (const item of placed) {
      const last = groups.at(-1);
      if (item.group !== null && last?.[0].group === item.group && last.at(-1) === placed[placed.indexOf(item) - 1]) last.push(item);
      else groups.push([item]);
    }

    // Justify to a fixed width so every card's staff box has the same height.
    const width = 36, justify = (width - 4.2) / (x - 3.6);
    for (const item of placed) item.x = 3.6 + (item.x - 3.6) * justify;
    for (let ly = 0; ly <= 4; ly++) add('line', { x1: 0, x2: width, y1: ly, y2: ly, ...line(.1) });
    add('line', { x1: width - .75, x2: width - .75, y1: 0, y2: 4, ...line(.12) });
    add('line', { x1: width - .2, x2: width - .2, y1: 0, y2: 4, ...line(.4) });

    // Each note's marks share a group so playback can light the sounding note.
    for (const item of placed) {
      item.g = add('g', { class: 'staff-note' });
      add('circle', { class: 'staff-marker', cx: item.x, cy: item.note.isRest ? 2.4 : item.y, r: 1.15 }, item.g);
    }
    for (const group of groups) {
      const head = group[0];
      if (head.note.isRest) {
        add('path', { d: `M${head.x + .45} 1.55L${head.x - .1} 3.3`, ...line(.18), 'stroke-linecap': 'round' }, head.g);
        add('path', { d: `M${head.x - .45} 1.5C${head.x - .3} 2.1 ${head.x + .2} 1.95 ${head.x + .45} 1.55`, ...line(.16) }, head.g);
        add('circle', { cx: head.x - .3, cy: 1.55, r: .25, ...ink }, head.g);
        continue;
      }
      const up = group.reduce((sum, item) => sum + item.y, 0) / group.length >= 2, dir = up ? -1 : 1;
      for (const item of group) {
        const { x: nx, y: ny } = item;
        for (let ly = -1; ly >= ny - .01; ly--) add('line', { x1: nx - 1, x2: nx + 1, y1: ly, y2: ly, ...line(.1) }, item.g);
        for (let ly = 5; ly <= ny + .01; ly++) add('line', { x1: nx - 1, x2: nx + 1, y1: ly, y2: ly, ...line(.1) }, item.g);
        add('ellipse', { cx: nx, cy: ny, rx: .62, ry: .44, transform: `rotate(-20 ${nx} ${ny})`, ...ink }, item.g);
        if (item.accidental === 'sharp') {
          const ax = nx - 1.55;
          add('path', { d: `M${ax - .2} ${ny - 1.1}V${ny + 1.2}M${ax + .2} ${ny - 1.2}V${ny + 1.1}`, ...line(.1) }, item.g);
          add('path', { d: `M${ax - .5} ${ny - .25}L${ax + .5} ${ny - .55}M${ax - .5} ${ny + .55}L${ax + .5} ${ny + .25}`, ...line(.26) }, item.g);
        } else if (item.accidental === 'natural') {
          const ax = nx - 1.45;
          add('path', { d: `M${ax - .3} ${ny - 1.2}V${ny + .5}M${ax + .3} ${ny - .5}V${ny + 1.2}`, ...line(.1) }, item.g);
          add('path', { d: `M${ax - .3} ${ny - .2}L${ax + .3} ${ny - .4}M${ax - .3} ${ny + .45}L${ax + .3} ${ny + .25}`, ...line(.24) }, item.g);
        }
        if (parsed.grooveIndex === 3) add('circle', { cx: nx, cy: ny - dir * (ny % 1 ? .95 : 1.05), r: .17, ...ink }, item.g);
        item.stemX = up ? nx + .57 : nx - .57;
      }
      if (group.length === 1) {
        const { stemX, y, note } = head, end = y + dir * 3.5;
        add('line', { x1: stemX, x2: stemX, y1: y + dir * .15, y2: end, ...line(.12) }, head.g);
        for (let f = 0; f < (note.beats === .25 ? 2 : note.beats === .5 ? 1 : 0); f++) {
          const fy = end - dir * f * .8;
          add('path', { d: `M${stemX} ${fy}c.1 ${-dir} 1.3 ${-dir * 1.3} 1.1 ${-dir * 2.8}c-.05 ${dir * 1.1} -.6 ${dir * 1.5} -1.1 ${dir * 1.7}z`, ...ink }, head.g);
        }
        continue;
      }
      const first = group[0], last = group.at(-1);
      const slope = Math.max(-.15, Math.min(.15, (last.y - first.y) / (last.stemX - first.stemX)));
      const offset = Math[up ? 'min' : 'max'](...group.map(item => item.y + dir * 3.3 - slope * item.stemX));
      const beamY = bx => offset + slope * bx;
      const beam = (x1, x2, level) => {
        const y1 = beamY(x1) - dir * level * .8, y2 = beamY(x2) - dir * level * .8;
        add('path', { d: `M${x1} ${y1}L${x2} ${y2}L${x2} ${y2 - dir * .5}L${x1} ${y1 - dir * .5}z`, ...ink });
      };
      for (const item of group) add('line', { x1: item.stemX, x2: item.stemX, y1: item.y + dir * .15, y2: beamY(item.stemX), ...line(.12) }, item.g);
      beam(first.stemX, last.stemX, 0);
      group.forEach((item, i) => {
        if (item.note.beats !== .25) return;
        const next = group[i + 1], prev = group[i - 1];
        if (next?.note.beats === .25) beam(item.stemX, next.stemX, 1);
        else if (prev?.note.beats !== .25) beam(next ? item.stemX : item.stemX - 1, next ? item.stemX + 1 : item.stemX, 1);
      });
    }
    svg.setAttribute('viewBox', `0 -3.5 ${width} 11`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Fanfare in ${parsed.scale}: ${notes.map(n => n.isRest ? 'rest' : n.name).join(', ')}`);
    return svg;
  }
  // A verified pack can prepare the artwork before it is shown. Start all the clocks
  // together on open, even if the player left the pack waiting for a long time.
  function prepareCard(item, { firstOpen = false, inspect = null, swiped } = {}) {
    const card = document.createElement('article');
    card.className = 'trading-card';
    card.dataset.finish = item.model.grade;
    // Prepare the foil at the renderer's resting position.
    card.style.setProperty('--light-y', '50%');
    const signX = Math.random() < .5 ? -1 : 1, signY = Math.random() < .5 ? -1 : 1;
    const dur = 0.58 + Math.random() * 0.14, rest = 20 + Math.random() * 4;
    card.style.setProperty('--wobble-rx', `${((7 + Math.random() * 5) * signX).toFixed(1)}deg`);
    card.style.setProperty('--wobble-ry', `${((6 + Math.random() * 6) * signY).toFixed(1)}deg`);
    card.style.setProperty('--wobble-y', `${((22 + Math.random() * 8) / 16).toFixed(4)}rem`);
    card.style.setProperty('--wobble-dur', `${dur.toFixed(2)}s`);
    card.style.setProperty('--popout-peak', `${((40 + Math.random() * 10) / 16).toFixed(4)}rem`);
    card.style.setProperty('--popout-rest', `${(rest / 16).toFixed(4)}rem`);
    card.style.setProperty('--float-min', `${((17 + Math.random() * 3) / 16).toFixed(4)}rem`);
    card.style.setProperty('--float-max', `${((24 + Math.random() * 4) / 16).toFixed(4)}rem`);
    card.style.setProperty('--float-y', `${((-1.5 - Math.random() * 1.5) / 16).toFixed(4)}rem`);
    card.style.setProperty('--float-dur', `${(3.0 + Math.random() * 1.2).toFixed(2)}s`);
    card.style.setProperty('--float-delay', `${dur.toFixed(2)}s`);
    const cardEffects = [];
    cardEffects.deferLighting = true;
    let lightX = 0, lightY = 0;
    // Share the renderer's smoothed light source with every printed foil surface.
    cardEffects.push((x, y) => {
      lightX = x; lightY = y;
      card.style.setProperty('--foil-angle', `${125 + x * 30 - y * 20}deg`);
      card.style.setProperty('--foil-glint', String(.45 + .5 * Math.abs(x * .7 - y * .3)));
    });
    const cardBg = ubuRender.cardMaterials?.(item.model, cardEffects);
    if (cardBg) card.append(cardBg);
    const hologram = document.createElement('div'); hologram.className = 'card-hologram'; hologram.setAttribute('aria-hidden', 'true');
    card.append(hologram);
    const top = document.createElement('div'); top.className = 'card-top';
    const brand = document.createElement('img'); brand.src = 'assets/ububall-logo.svg'; brand.alt = 'ububall';
    const serialNum = item.result?.certificate?.serial || '';
    top.append(brand);
    if (item.model.edition) {
      const seal = document.createElement('span');
      seal.className = 'edition-seal';
      seal.textContent = item.model.edition.front || item.model.edition.back ? 'Uboid' : 'Special Edition';
      top.append(seal);
    }
    // A two-sided coin: the face, and the stamped back that shows when a dance turns it round.
    // Stacked discs between them form a ridged edge, so it turns as a solid disc, not a flat circle.
    const art = document.createElement('div'), ubuArt = document.createElement('div');
    art.className = 'card-art'; ubuArt.className = 'ubu-coin';
    ubuArt.style.setProperty('--coin-color', item.model.attributes.background.hex);
    const COIN_LAYERS = 12;
    for (let i = 0; i < COIN_LAYERS; i++) {
      const layer = document.createElement('i'); layer.className = 'coin-edge';
      layer.style.setProperty('--depth', ((i + .5) / COIN_LAYERS - .5).toFixed(3)); ubuArt.append(layer);
    }
    // Replay the finish and its sound on every opening. Score callouts stay first-only.
    const materialUbu = isMaterialItem(item);
    const reveal = materialUbu ? ubuRender.reveal(item.model, card, cardEffects) : null;
    ubuArt.append(reveal?.svg || ubuRender(item.model, 'oomark', card, cardEffects));
    // Only a dance can expose the reverse. Load custom images up front, but leave the
    // stamped back's paths and masks out of the card swap until the first dance.
    let back = null;
    const prepareBack = () => {
      if (back) return;
      const start = cardEffects.length;
      back = ubuRender.back(item.model, cardEffects);
      if (lightX || lightY) for (let i = start; i < cardEffects.length; i++) cardEffects[i](lightX, lightY);
      ubuArt.append(back);
    };
    if (item.model.edition?.back) prepareBack();
    let pending;
    // Keep the real arrival, highlights and callouts for the visible card. The Mint
    // advances this iterator only while idle and may call open() after any step.
    function* warm(host) {
      pending = [...card.querySelectorAll(':scope > *, .card-stats, .card-fanfare, .ubu-coin > svg')];
      for (const part of pending) part.style.visibility = 'hidden';
      host.append(card);
      yield;
      host.classList.add('rim');
      yield;
      host.classList.add('glint');
      yield;
      while (pending.length) {
        pending.shift().style.visibility = '';
        yield;
      }
      host.classList.add('arriving');
      reveal?.frame(.065, true);
      yield;
      reveal?.frame(.35, true);
      yield;
    }
    function open(playSound = true) {
      if (pending) {
        for (const part of pending) part.style.visibility = '';
        reveal?.frame(0);
      }
      cardEffects.startLighting?.();
      if (playSound && (firstOpen || materialUbu)) {
        window.ubuAudio?.playPack('reveal', { charged: chargedUbu, material: materialUbu, textures: reveal?.textures });
      }
      if (!reveal) return card;
      // The coin arrives while the finish lights up. Never hold a swipe for the animation.
      const start = performance.now();
      const paint = now => {
        if (!card.isConnected || card.closest('.panning') || motionOff()) {
          reveal.frame(Infinity);
          return;
        }
        if (reveal.frame((now - start) / 1000)) requestAnimationFrame(paint);
      };
      if (motionOff()) reveal.frame(Infinity);
      else requestAnimationFrame(paint);
      return card;
    }
    art.append(ubuArt);
    let lastDance = -1, dancing = null;
    const dance = () => {
      if (dancing || motionOff()) return;
      prepareBack();
      let pick;
      do pick = Math.floor(Math.random() * UBU_DANCES.length); while (pick === lastDance);
      lastDance = pick;
      const { frames, duration } = UBU_DANCES[pick];
      // Added on top of the pop-out float, so the dance never resets its depth.
      dancing = ubuArt.animate(frames, { duration, easing: 'ease-in-out', composite: 'add' });
      dancing.onfinish = dancing.oncancel = () => { dancing = null; };
    };
    const nameStack = document.createElement('div'); nameStack.className = 'card-title-stack';
    const name = document.createElement('h3'); name.textContent = item.model.parts.fullName;
    if (item.model.edition) {
      name.style.setProperty('--letters', String(name.textContent.length));
      name.title = name.textContent;
      name.setAttribute('aria-label', name.textContent);
    }
    nameStack.append(name);
    const cardArchText = window.ubuArchetype ? ubuArchetype.format(item.model) : '';
    if (cardArchText) {
      const cardArch = document.createElement('p');
      cardArch.className = 'card-archetype';
      cardArch.textContent = cardArchText;
      nameStack.append(cardArch);
    }
    const badge = document.createElement('div'); badge.className = 'card-ubuquity'; badge.dataset.grade = item.model.grade;
    const caption = document.createElement('span'); caption.className = 'badge-caption'; caption.textContent = 'Ubuquity';
    const lettering = document.createElement('strong'); lettering.className = 'grade-lettering'; lettering.textContent = item.model.grade;
    badge.append(caption, lettering);
    const stats = document.createElement('section'); stats.className = 'card-stats'; stats.setAttribute('aria-label', 'Average stats by group');
    const statsTitle = document.createElement('h4'); statsTitle.textContent = 'Stat profile'; stats.append(statsTitle);
    const groups = [
      ['Movement', '#76b9ef', ['impulse', 'traction', 'spin', 'curve']],
      ['Physical', '#42c66b', ['size', 'mass', 'bounciness', 'grip']],
      ['Engagement', '#ff9954', ['power', 'reach', 'strength', 'stability']],
      ['Super', '#ff7197', ['efficiency', 'synergy', 'chemistry']]
    ];
    for (const [label, color, keys] of groups) {
      const average = keys.reduce((sum, key) => sum + item.model.stats[key], 0) / keys.length;
      const row = document.createElement('div'), caption = document.createElement('span'), bar = document.createElement('div'), fill = document.createElement('i');
      row.className = 'card-stat'; row.style.setProperty('--stat-color', color);
      caption.textContent = label; bar.className = 'stat-bar';
      bar.setAttribute('role', 'meter'); bar.setAttribute('aria-label', label);
      bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '255'); bar.setAttribute('aria-valuenow', average.toFixed(2));
      fill.style.width = `${average / 255 * 100}%`; bar.append(fill); row.append(caption, bar); stats.append(row);
    }
    // The back of the stat panel lists every stat and the Ubuquity rating.
    const statsBack = document.createElement('section'); statsBack.className = 'card-stats card-stats-back'; statsBack.setAttribute('aria-label', 'All stats');
    const backTitle = document.createElement('h4'), fullStats = document.createElement('div');
    backTitle.textContent = 'Full stats'; fullStats.className = 'full-stats';
    const statRow = (label, value, max, color) => {
      const row = document.createElement('div'), name = document.createElement('span'), number = document.createElement('b');
      row.className = 'full-stat'; row.style.setProperty('--stat-color', color); row.style.setProperty('--stat-fill', `${value / max * 100}%`);
      name.textContent = label; number.textContent = String(value); row.append(name, number);
      return row;
    };
    for (const [label, color, keys] of groups) {
      const group = document.createElement('div'), heading = document.createElement('h5');
      heading.textContent = label; heading.style.color = color; group.append(heading);
      if (label === 'Super') {
        const rating = statRow('Ubuquity', item.model.rating, 1023, color);
        const ratingGrade = document.createElement('em'); ratingGrade.dataset.grade = item.model.grade; ratingGrade.textContent = item.model.grade;
        rating.firstChild.after(ratingGrade); group.append(rating);
      }
      for (const key of keys) group.append(statRow(key[0].toUpperCase() + key.slice(1), item.model.stats[key], 255, color));
      fullStats.append(group);
    }
    statsBack.append(backTitle, fullStats);
    const statFlip = document.createElement('div'); statFlip.className = 'stat-flip';
    statFlip.setAttribute('aria-pressed', 'false');
    statFlip.setAttribute('aria-label', 'Flip between stat profile and full stats'); statsBack.inert = true;
    statFlip.append(stats, statsBack);
    const flipStats = () => {
      const flipped = statFlip.classList.toggle('flipped');
      statFlip.setAttribute('aria-pressed', String(flipped)); stats.inert = flipped; statsBack.inert = !flipped;
    };
    const pressable = (el, action) => {
      el.tabIndex = 0; el.setAttribute('role', 'button');
      el.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault(); action();
      });
    };
    pressable(statFlip, flipStats);
    art.setAttribute('aria-label', `Make ${item.model.parts.fullName} dance`);
    pressable(art, dance);
    const targets = [[statFlip, flipStats], [art, dance]];
    if (inspect) {
      nameStack.setAttribute('aria-label', 'View ' + item.model.parts.fullName + ' details');
      pressable(nameStack, inspect);
      targets.push([nameStack, inspect]);
    }
    const abilityRes = item.ability || (window.ability && item.model ? ability.scoreAbility(item.model) : null);
    const chargedUbu = Boolean(abilityRes && (window.ability?.isCharged ? ability.isCharged(abilityRes) : abilityRes.percentile >= 90));
    card.classList.toggle('is-charged-ubu', chargedUbu);
    card.classList.toggle('is-material-ubu', materialUbu);
    if (firstOpen && (chargedUbu || materialUbu)) {
      card.classList.add('is-first-open');
      if (chargedUbu) art.append(createPackScene.makeElectricArcs('card-art-charge-fx'));
      if (materialUbu && !reveal) art.append(makeMaterialSparkles('card-art-material-fx', 4));
      // The sparks inside each burst loop. Retire them once their wrapper has faded out.
      card.addEventListener('animationend', event => {
        if (event.animationName === 'card-fx-window') event.target.remove();
      });
    }
    if (reveal) card.classList.add('has-material-reveal');
    let abilityEl = null;
    if (abilityRes) {
      abilityEl = document.createElement('div'); abilityEl.className = 'card-ability';
      if (chargedUbu) abilityEl.classList.add('is-charged');
      const abilityCaption = document.createElement('span'), abilityValue = document.createElement('strong');
      abilityCaption.textContent = 'Ability'; abilityValue.textContent = ubuList.rarityScore(abilityRes.percentile);
      abilityEl.append(abilityCaption, abilityValue);
      if (chargedUbu && firstOpen) abilityEl.append(createPackScene.makeElectricArcs('ledge-charge-fx'));
    }
    const rarityEl = document.createElement('div'); rarityEl.className = 'card-rarity';
    if (materialUbu) rarityEl.classList.add('is-material');
    const rarityCaption = document.createElement('span'), rarityValue = document.createElement('strong');
    rarityCaption.textContent = 'Rarity'; rarityValue.textContent = ubuList.rarityScore(item.rarity.percentile);
    if (item.model.edition) {
      rarityCaption.textContent = 'Edition';
      rarityValue.textContent = editionNumber(item.model.edition);
    }
    rarityEl.append(rarityCaption, rarityValue);
    if (materialUbu && firstOpen) rarityEl.append(makeMaterialSparkles('ledge-material-fx', 2));
    let serialEl = null;
    if (serialNum) {
      serialEl = document.createElement('div'); serialEl.className = 'card-serial';
      const serialCaption = document.createElement('span'), serialValue = document.createElement('strong');
      serialCaption.textContent = 'Serial No.'; serialValue.textContent = ubuList.serialLabel(serialNum);
      serialEl.append(serialCaption, serialValue);
    }
    const supers = document.createElement('section'); supers.className = 'card-supers'; supers.setAttribute('aria-label', 'Supers');
    const supersIcons = document.createElement('div');
    for (const id of new Set(item.model.supers.map(slot => slot % 8))) {
      const mastery = ububallPhysics.superMastery(item.model.supers, id);
      const power = ububallPhysics.SUPERS[id], icon = document.createElement('img');
      icon.src = power.icon; icon.alt = mastery.displayName;
      const masteryDesc = mastery.copies > 1 ? ` (+${(mastery.bonusTicks / 240).toFixed(1)}s duration, +${mastery.bonusRefund}% refund)` : '';
      icon.title = `${mastery.displayName}: ${power.desc}${masteryDesc}`;
      supersIcons.append(icon);
    }
    supers.append(supersIcons);
    const side = document.createElement('div'); side.className = 'card-side'; side.append(statFlip);
    if (item.model.voice && window.ubuAudio) {
      const parsed = ubuAudio.parseVoiceInfo(item.model.voice);
      const fanfare = document.createElement('section');
      fanfare.className = 'card-fanfare' + (parsed.hasSignatureDrop ? ' has-drop' : '');
      const heading = document.createElement('h4'), meta = document.createElement('span');
      const stateIcon = gameUi.icon('player-play');
      const setFanfarePlaying = playing => {
        fanfare.classList.toggle('is-playing', playing);
        if (!playing) fanfare.classList.remove('is-chorus');
        fanfare.setAttribute('aria-pressed', String(playing));
        stateIcon.querySelector('use')?.setAttribute('href', playing ? '#icon-player-stop' : '#icon-player-play');
      };
      heading.append(stateIcon, item.model.voice.clip ? 'Custom fanfare' : 'Fanfare');
      if (parsed.hasSignatureDrop) {
        const dropBadge = document.createElement('em');
        dropBadge.className = 'fanfare-drop-badge';
        dropBadge.title = `1/32 Signature Drop: ${parsed.signatureDrop}`;
        dropBadge.append(gameUi.icon('sparkles'), parsed.signatureDrop);
        heading.append(dropBadge);
      }
      meta.textContent = `${parsed.tempoBpm} BPM · ${parsed.backingTexture}`;
      const staff = fanfareStaff(parsed), marks = staff.querySelectorAll('.staff-note');
      heading.append(meta); fanfare.append(heading, staff); side.append(fanfare);
      fanfare.title = `${parsed.scale} · ${parsed.phraseForm} · ${parsed.backingTexture} · ${parsed.drumBass} · ${parsed.acousticStage}${parsed.hasSignatureDrop ? ` · ${parsed.signatureDrop}` : ''}`;
      fanfare.setAttribute('aria-label', `Play goal anthem (${parsed.backingTexture}, ${parsed.tempoBpm} BPM${parsed.hasSignatureDrop ? `, ${parsed.signatureDrop}` : ''})`);
      fanfare.setAttribute('aria-pressed', 'false');
      let playback = null;
      const playFanfare = () => {
        if (playback) { playback.stop(); return; }
        if (!ubuAudio.getAudioContext?.()) return;
        setFanfarePlaying(true);
        playback = ubuAudio.playFanfare(item.model.voice, null, index => {
          const isChorus = index >= 8;
          const staffIndex = index >= 8 ? index - 8 : index;
          fanfare.classList.toggle('is-chorus', isChorus);
          marks.forEach((mark, i) => mark.classList.toggle('is-playing', i === staffIndex));
          if (index !== -1) return;
          playback = null; setFanfarePlaying(false);
        });
      };
      pressable(fanfare, playFanfare);
      targets.push([fanfare, playFanfare]);
    }
    // Touch tilting captures the pointer on the card, so hit-test the panels from the card's clicks;
    // assistive-tech / keyboard synthetic clicks (detail === 0) match the activated target directly.
    card.addEventListener('click', event => {
      if (swiped?.()) return;
      if (event.target.closest?.('.card-heart')) return;
      if (event.detail === 0) {
        for (const [el, action] of targets) if (el.contains(event.target)) return action();
      }
      for (const [el, action] of targets) {
        const box = el.getBoundingClientRect();
        if (event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom) return action();
      }
    });
    card.append(top, ...(serialEl ? [serialEl] : []), badge, art, nameStack, side, ...(abilityEl ? [abilityEl] : []), rarityEl, supers);
    return { warm, open };
  }
  function tradingCard(item, options) {
    return prepareCard(item, options).open(options?.playSound);
  }
  return { tradingCard, prepareCard, motionOff, isMaterialItem, makeMaterialSparkles, editionNumber };
})();
