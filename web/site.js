'use strict';
(() => {
  const $ = id => document.getElementById(id);
  // The Mint's page. ububall-mint.js knows where everything on it stands, and runs its lights and its camera.
  const stage = $('mint-stage'), mint = ububallMint;
  const motionOff = () => document.documentElement.hasAttribute('data-reduced') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const waitMs = ms => motionOff() || ms <= 0 ? Promise.resolve() : new Promise(resolve => setTimeout(resolve, ms));
  const onMintShot = () => document.body?.dataset?.shot === 'mint';

  let config = { ready: false }, session = null, current = null, busy = false, picking = false;
  // `opening` is the wrapper coming off, `leaving` a finished pack's ubus running off, and `retry` what to do about whatever failed.
  let offer = null, opening = null, leaving = false, retry = null;
  // Why there is no collection to show, if that failed.
  let outOfPacks = false, collectionFailed = '';
  let pack = null, packKey = '', pendingKey = '', revealIndex = 0, revealOpen = false, revealSeq = 0, cardAt = 0, lastSwipeAt = -1e9;
  let coinLandTimer = 0;
  const clearCoinTimer = () => { if (coinLandTimer) { clearTimeout(coinLandTimer); coinLandTimer = 0; } };

  const VOLT_HEX = '#0066FF';
  function blendHex(hexA, hexB, t) {
    if (typeof hexA !== 'string' || !/^#[0-9a-f]{6}$/i.test(hexA)) return hexB;
    if (typeof hexB !== 'string' || !/^#[0-9a-f]{6}$/i.test(hexB)) return hexA;
    const k = Math.max(0, Math.min(1, t));
    return '#' + [1, 3, 5].map(i => {
      const a = parseInt(hexA.slice(i, i + 2), 16), b = parseInt(hexB.slice(i, i + 2), 16);
      return Math.round(a + (b - a) * k).toString(16).padStart(2, '0');
    }).join('');
  }
  const packChargeOf = option => Math.max(0, Math.min(5, Math.trunc(option?.charge) || 0));
  function packSpotColor(option) {
    const bg = option?.hints?.[0]?.background || '#ffecd2';
    const c = packChargeOf(option);
    return c > 0 ? blendHex(bg, VOLT_HEX, Math.min(1, .24 + c * .152)) : bg;
  }
  function isChargedItem(item) {
    if (!item) return false;
    const res = item.ability || (window.ability && item.model ? ability.scoreAbility(item.model) : null);
    if (window.ability?.isCharged) return ability.isCharged(res || item.model);
    return Boolean(res && typeof res.percentile === 'number' && res.percentile >= 90);
  }
  function isMaterialItem(item) {
    if (item?.model?.edition?.front) return false;
    const attrs = item?.model?.attributes;
    return Boolean(attrs && Object.values(attrs).some(a => Boolean(a?.texture)));
  }
  function silhouetteSpotColor(item) {
    const charged = isChargedItem(item), material = isMaterialItem(item);
    if (charged && material) return '#d9ecff';
    if (charged) return '#8ec0ff';
    if (material) return '#fff0c2';
    return '#ffecd2';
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

  // ---- What is lit. Every pack has a light over it, and so does every ubu that comes out of one. ----
  const lightChoices = () => mint.light(offer.choices.map((option, i) => ({ id: 'pack-' + i, on: ['pack', i], size: 1 + .05 * packChargeOf(option), color: packSpotColor(option) })));
  // The open pack's ubus, or with `active` the one whose card is up and the others beside it. `out` ones come out of the pack's light.
  const lightUbus = (active = -1, out = false) => mint.light(pack.items.map((item, i) => ({
    id: 'ubu-' + i, on: ['ubu', i, pack.items.length], size: i === active ? 1.35 : 1, alpha: active < 0 || i === active ? 1 : .8,
    color: i < pack.seen || i === active ? item.model.attributes.background.hex : silhouetteSpotColor(item)
  })), { out });

  // ---- The packs. ----
  function sceneOf(button, across, name) {
    const canvas = button.querySelector('canvas');
    let scene = null;
    try { scene = createPackScene(canvas, { across }); } catch {}
    if (!scene) { canvas.hidden = true; button.append(name); }
    return scene;
  }
  // The Bonus Packs that wait are a pile under one light, and the one on top is the next to open. They are all one color.
  const BONUS_UNITS = 524, PACK_UNITS = 300;
  let bonusColor;
  const dressBonus = scene => { if (scene) bonusColor = scene.setStarter('Bonus Pack', bonusColor); return scene; };
  const bonusPack = (() => {
    const host = $('bonus-pack'), button = host.querySelector('button'), scene = dressBonus(sceneOf(button, BONUS_UNITS, 'Bonus Pack'));
    for (let i = 0; i < 2; i++) {
      const behind = Object.assign(document.createElement('div'), { className: 'pack-behind' });
      behind.setAttribute('aria-hidden', 'true');
      behind.append(document.createElement('canvas'));
      host.insertBefore(behind, button);
      dressBonus(createPackScene(behind.firstChild, { across: BONUS_UNITS }));
    }
    button.addEventListener('click', () => { if (session?.owner) void openBonus(); else $('signed-out-signin').click(); });
    return { host, button, scene };
  })();
  // Home has the signup one on its team's piece until it is opened.
  dressBonus(sceneOf($('home-pack').querySelector('button'), undefined, 'Bonus Pack'));
  const choiceViews = Array.from({ length: 3 }, (_, i) => {
    const host = Object.assign(document.createElement('article'), { className: 'pack-option' }), button = Object.assign(document.createElement('button'), { type: 'button', className: 'candy-pack', disabled: true });
    button.setAttribute('aria-label', `Choose pack ${i + 1}`);
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    button.append(canvas);
    host.style.setProperty('--bob-delay', `${-i * .7}s`);
    host.append(button, makeMaterialSparkles('pack-sparkle'));
    $('pack-choices').append(host);
    const view = { host, button, scene: sceneOf(button, PACK_UNITS, `Pack ${i + 1}`) };
    button.addEventListener('click', () => { if (opening === view) knock(); else void selectPack(i); });
    return view;
  });
  // Some wrappers open by being tapped, on the pack or on the big key.
  function knock() {
    if (opening?.scene?.tap() && !opening.scene.awaitingTap()) syncMintStage();
  }
  // Sounds need a page gesture first; packs dealt on page load, or while another screen is up, stay silent.
  const sound = (kind, name, opts) => { if (navigator.userActivation?.hasBeenActive && onMintShot()) window.ubuAudio?.[kind]?.(name, opts); };

  // Take the wrapper off, then bring its ubus out onto the stage.
  async function unwrap(view) {
    const { host, button, scene } = view;
    host.classList.add('is-opening');
    const done = scene?.play(pack.items.length, pack.items.map(item => item.model), { silhouette: true });
    if (scene?.awaitingTap()) button.setAttribute('aria-label', 'Crack it');
    syncMintStage();
    await done;
    if (opening !== view) return; // Signed out meanwhile.
    const from = motionOff() ? null : scene?.ubusOut(pack.items.length);
    revealIndex = 0;
    status('');
    busy = false; opening = null;
    const revealed = onMintShot() ? beginStageReveal({ fresh: true, from }) : syncMintStage();
    host.classList.remove('is-opening');
    scene?.reset();
    await revealed;
  }
  async function openBonus() {
    const kind = ubuStarter.bonus();
    if (busy || pack || !kind) return;
    busy = true; opening = bonusPack;
    syncMintStage();
    let claimed = false;
    try {
      pack = await readPack((await ubuStarter.claim(kind)).certificates);
      claimed = true;
      try { savePack(); } catch {}
      await unwrap(bonusPack);
    } catch (error) {
      if (!claimed) pack = null;
      busy = false; opening = null;
      bonusPack.host.classList.remove('is-opening');
      syncMintStage();
      if (await gameUi.confirm({ title: 'Could not open your pack', message: error.message, confirmLabel: 'Retry' })) return openBonus();
    }
    void ubuStarter.refresh().catch(() => {});
  }

  // ---- The page. This puts on it whatever there is to see now and gives the big key its next job. Opening a pack and going
  // through its ubus run their own lights and camera. ----
  const BONUS_FOR = { signup: 'For signing up.', tour: 'For finishing the tour.', daily: 'Today’s pack.' };
  let act = null;
  function syncMintStage() {
    if (linkedReady && linkedCode && packKey && !pack && !busy && !revealOpen && session?.owner && location.pathname === '/mint') queueMicrotask(openLinkedCode);
    const owner = Boolean(session?.owner), bonus = owner ? ubuStarter.waiting() : [], card = revealOpen && $('card-stage').firstElementChild, was = stage.dataset.show;
    const deals = ubuStarter.status && (offer || !retry && !outOfPacks && config.ready && (config.lifetimeLimit || localStorage.getItem(pendingKey)));
    const show = !sessionChecked ? retry ? 'bare' : 'wait' : !owner ? 'in' : card ? 'reveal' : opening || leaving || revealOpen ? 'open' : pack ? 'half' : !ubuStarter.known ? 'wait' : bonus.length ? 'bonus' : deals ? 'pick' : 'bare';
    const again = show === 'bare' && (retry || owner && config.ready && !ubuStarter.status && (() => ubuStarter.refresh().then(() => status(''), error => status(error.message))));
    stage.dataset.show = show;

    $('bonus-pack').hidden = opening !== bonusPack && show !== 'bonus' && show !== 'in';
    if (show === 'bonus') $('bonus-pack').dataset.count = Math.min(3, bonus.length); else if (show === 'in') $('bonus-pack').dataset.count = 1;
    bonusPack.button.disabled = busy || show === 'in' && !config.login;
    bonusPack.button.setAttribute('aria-label', show === 'in' ? 'Sign in with Discord' : 'Open your Bonus Pack');
    $('pack-choices').hidden = !(show === 'pick' && offer || choiceViews.includes(opening));
    for (const view of choiceViews) view.button.disabled = show === 'pick' ? busy || !offer : !(opening === view && view.scene?.awaitingTap());
    $('mint-ubus').hidden = !(show === 'half' || show === 'reveal' || leaving || revealOpen);
    $('mint-reveal').hidden = $('pause-reveal').hidden = $('reveal-fav').hidden = show !== 'reveal';

    const [number, words] = show === 'bonus' ? [bonus.length, bonus.length === 1 ? 'pack' : 'packs'] : show === 'pick' ? ['', 'Pick a pack'] : show === 'reveal' ? [revealIndex + 1, 'of ' + pack.items.length] : show === 'half' ? [pack.items.length - pack.seen, 'left'] : ['', 'Ubu Mint'];
    // What is on its way out keeps its words.
    if (show !== 'open' && show !== 'wait') {
      $('pack-title').firstElementChild.textContent = number; $('pack-title').lastElementChild.textContent = words;
      $('pack-subtitle').textContent = show === 'bonus' ? BONUS_FOR[bonus[0]] : '';
    }
    const label = show === 'bonus' ? ['Open', openBonus] : show === 'open' && opening?.scene?.awaitingTap() ? ['Crack it', knock] : show === 'half' ? ['Continue', resumePack] : again ? ['Try again', again]
      : show === 'reveal' ? revealIndex < pack.items.length - 1 ? ['Next', () => navigatePack(1)] : ['Done', finishPack] : null;
    act = label?.[1] ?? null;
    if (label) $('mint').querySelector('.block').textContent = label[0];
    $('mint').hidden = !label;
    $('edition-actions').hidden = !owner || !packKey || Boolean(pack);
    $('edition-admin').hidden = !session?.admin || window.ubuPlatform?.isNative;
    if (show === 'bare' && sessionChecked && !$('status').textContent) status(outOfPacks ? "You've opened every pack you can. Enjoy your ubus!" : !config.ready ? 'Minting closed' : config.lifetimeLimit ? '' : 'No packs are available for this account.', true);
    else if (was === 'bare' && show !== 'bare') status('', true);
    syncFaces(show);

    if (show === 'half') { renderStageUbus(); lightUbus(); }
    else if (show === 'pick' && offer) lightChoices();
    else if (show !== 'open' && show !== 'reveal') mint.light([{ id: 'packs', alpha: show === 'bonus' || show === 'in' ? 1 : .45 }]);
    if (show !== 'open' && show !== 'reveal') mint.film();
    if (show === 'bonus' && was === 'open' && !motionOff()) $('bonus-pack').animate([{ opacity: 0, scale: .9 }, { opacity: 1, scale: 1 }], { duration: 380, easing: 'ease-out' });
    // The keyboard goes on to what comes next when what it was on goes away.
    if (was !== 'wait' && gameUi.byKeys() && onMintShot() && (document.activeElement === document.body || stage.contains(document.activeElement) && !document.activeElement.checkVisibility({ visibilityProperty: true })))
      (label ? $('mint') : choiceViews.find(view => !view.button.disabled)?.button)?.focus();
    if (show === 'pick' && !offer && !busy) void loadChoices();
  }
  $('mint').addEventListener('click', () => { void act?.(); });

  // The row of faces: the pack that is open, black until you have seen each one, or else the last one you opened.
  const lastPack = () => {
    const minted = ubuList.items().filter(item => item.certificate && item.model), newest = Math.max(...minted.map(item => item.issuedAt || 0));
    return minted.filter(item => item.issuedAt === newest).sort((a, b) => a.serial.localeCompare(b.serial)).slice(0, 5);
  };
  function syncFaces(show = stage.dataset.show) {
    const open = show === 'reveal';
    if (show === 'open' || show === 'half') return; // It is out of sight.
    const items = open ? pack.items : session?.owner ? lastPack() : [], serialOf = item => item.serial ?? item.result.certificate.serial, host = $('pack-faces'), key = items.map(serialOf).join();
    $('pack-strip').hidden = !items.length;
    if (host.dataset.pack !== key) {
      host.dataset.pack = key;
      host.replaceChildren(...items.map((item, i) => {
        const face = Object.assign(document.createElement('button'), { type: 'button', className: 'pack-face' });
        face.addEventListener('click', () => { if (revealOpen) void goToRevealIndex(i); else window.showUbuViewer(serialOf(item)); });
        return face;
      }));
    }
    [...host.children].forEach((face, i) => {
      const { model } = items[i], seen = !open || i < pack.seen;
      if (seen && !face.firstElementChild) face.append(ubuRender.spriteImg(model, '', 128));
      face.disabled = open && i > pack.seen;
      face.setAttribute('aria-label', seen ? `Show ${model.parts.fullName}` : `Reveal ubu ${i + 1}`);
      if (open && i === revealIndex) face.setAttribute('aria-current', 'true'); else face.removeAttribute('aria-current');
    });
  }
  window.addEventListener('ubu-list:change', () => syncFaces());

  const FAV_STORAGE_KEY = 'ubumint:favorites';
  const isFavorite = serial => ubuList.get(serial)?.favorite === true;
  function toggleFavorite(serial) {
    ubuList.setFavorite(serial, !isFavorite(serial)).catch(error => status('Could not update favorite: ' + error.message));
  }
  // Reveal and viewer hearts follow the shared list; its tiles update themselves.
  function syncFavoriteButtons() {
    for (const btn of document.querySelectorAll(':is(.card-heart, #reveal-fav)[data-serial]')) {
      const favorite = isFavorite(btn.dataset.serial);
      btn.classList.toggle('is-favorite', favorite);
      btn.setAttribute('aria-pressed', String(favorite));
    }
    if (current?.serial) {
      $('viewer-fav').hidden = !ubuList.get(current.serial);
      $('viewer-fav').classList.toggle('is-favorite', isFavorite(current.serial));
      $('viewer-fav').setAttribute('aria-pressed', String(isFavorite(current.serial)));
    }
  }
  window.addEventListener('ubu-list:change', syncFavoriteButtons);

  function syncAvatarChoice() {
    const item = current?.serial && ubuList.get(current.serial);
    const owned = session?.owner && item?.certificate && item.certificate === current.text;
    $('use-avatar').hidden = !owned;
    if (!owned) return;
    const selected = ubuAvatar.serial === item.serial;
    const button = $('use-avatar');
    button.disabled = ubuAvatar.saving;
    button.firstElementChild.textContent = selected ? 'Remove ' : 'Use as ';
    button.setAttribute('aria-label', button.textContent);
    button.setAttribute('aria-pressed', String(selected));
    button.dataset.tip = selected ? 'Your current avatar' : 'Other players see your avatar';
  }
  $('use-avatar').onclick = async () => {
    const item = current;
    if (!item?.serial) return;
    try { await ubuAvatar.set(ubuAvatar.serial === item.serial ? null : item.serial); }
    catch (error) { void gameUi.confirm({ title: 'Could not change your avatar', message: error.message, confirmLabel: 'OK', cancelLabel: null }); }
  };
  window.addEventListener('ubu:avatar', syncAvatarChoice);
  window.addEventListener('ubu-list:change', syncAvatarChoice);
  async function migrateBrowserFavorites() {
    let serials;
    try { serials = JSON.parse(localStorage.getItem(FAV_STORAGE_KEY) || '[]'); } catch { return; }
    if (!Array.isArray(serials)) return;
    serials = [...new Set(serials.filter(serial => typeof serial === 'string' && /^[0-9]{12}$/.test(serial)))];
    for (let i = 0; i < serials.length; i += 50) {
      await api('/api/favorites', post({ serials: serials.slice(i, i + 50) }));
    }
    // Import is idempotent and only updates ubus owned by the signed-in account.
    localStorage.removeItem(FAV_STORAGE_KEY);
  }

  const unseen = serial => pack?.items.slice(pack.seen).some(item => item.result.certificate.serial === serial);
  function savePack() {
    localStorage.setItem(packKey, JSON.stringify({ certificates: pack.items.map(item => item.text), editions: pack.items.map(item => item.edition || null), artwork: pack.items.map(item => item.artwork || null), seen: pack.seen }));
  }
  async function readPack(certificates, seen = 0, editions = [], revisions = []) {
    if (!Array.isArray(certificates) || !certificates.length || !Number.isInteger(seen) || seen < 0 || seen > certificates.length) throw new Error('Could not restore your pack. Your mint request is still safe to retry.');
    const items = await Promise.all(certificates.map(async (text, index) => {
      const result = await ubuFile.read(text, { allowUnsigned: false, resolveKey: ubuList.trustedKey });
      if (result.type !== 'signed') throw new Error('The pack contains an unsigned ubu.');
      const edition = editions[index], artwork = revisions[index];
      const model = await ubuList.verifiedModel(result, edition, artwork);
      return { text, result, model, edition, artwork, rarity: rarity.scoreRarity(model), ability: window.ability ? ability.scoreAbility(model) : null };
    }));
    return { items, seen };
  }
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
  function tradingCard(item, { firstOpen = false, playSound = true, inspect = null } = {}) {
    const card = document.createElement('article');
    card.className = 'trading-card';
    card.dataset.finish = item.model.grade;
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
    // Share the renderer's smoothed light source with every printed foil surface.
    cardEffects.push((x, y) => {
      card.style.setProperty('--foil-angle', `${125 + x * 30 - y * 20}deg`);
      card.style.setProperty('--foil-shadow-x', `${(-x * 1.5 / 16).toFixed(4)}rem`);
      card.style.setProperty('--foil-shadow-y', `${((2 - y) / 16).toFixed(4)}rem`);
      card.style.setProperty('--foil-glint', String(.45 + .5 * Math.abs(x * .7 - y * .3)));
    });
    const cardBg = ubuRender.cardMaterials?.(item.model, cardEffects);
    if (cardBg) card.append(cardBg);
    const hologram = document.createElement('div'); hologram.className = 'card-hologram'; hologram.setAttribute('aria-hidden', 'true');
    card.append(hologram);
    const top = document.createElement('div'); top.className = 'card-top';
    const brand = document.createElement('img'); brand.src = 'assets/ububall-logo.svg'; brand.alt = 'ububall';
    const serialNum = item.result.certificate?.serial || '';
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
    const reveal = materialUbu && ubuRender.reveal(item.model, card, cardEffects);
    ubuArt.append(reveal?.svg || ubuRender(item.model, 'oomark', card, cardEffects), ubuRender.back(item.model, cardEffects));
    if (reveal) {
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
    }
    art.append(ubuArt);
    let lastDance = -1, dancing = null;
    const dance = () => {
      if (dancing || motionOff()) return;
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
    if (firstOpen && (chargedUbu || materialUbu)) card.classList.add('is-first-open');
    if (chargedUbu) art.append(createPackScene.makeElectricArcs('card-art-charge-fx'));
    if (materialUbu && !reveal) art.append(makeMaterialSparkles('card-art-material-fx', 4));
    if (reveal) card.classList.add('has-material-reveal');
    if (playSound && (firstOpen || materialUbu)) {
      window.ubuAudio?.playPack('reveal', { charged: chargedUbu, material: materialUbu, textures: reveal?.textures });
    }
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
      if (performance.now() - lastSwipeAt < 90) return;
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
    return card;
  }
  // ---- The open pack's ubus on the stage, and going through their cards one by one. ----
  function renderStageUbus() {
    const host = $('mint-ubus'), count = pack.items.length, id = pack.items[0].result.certificate.serial;
    if (host.childElementCount !== count || host.dataset.packId !== id) {
      host.dataset.packId = id;
      host.replaceChildren(...pack.items.map((item, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mint-ubu';
        // The middle ones come out of the wrapper in front, as they are drawn in it.
        btn.style.zIndex = String(10 - Math.abs(i * 2 - (count - 1)));
        const charged = isChargedItem(item), material = isMaterialItem(item);
        btn.classList.toggle('is-charged', charged);
        btn.classList.toggle('is-material', material);
        btn.append(ubuRender(item.model, 'mint-ubu-svg'));
        if (charged) btn.append(createPackScene.makeElectricArcs('ubu-charge-fx'));
        if (material) btn.append(makeMaterialSparkles('ubu-material-fx'));
        btn.addEventListener('click', () => {
          if (busy) return;
          if (!revealOpen) { revealIndex = Math.min(i, pack.seen); void beginStageReveal(); }
          else if (i !== revealIndex) void goToRevealIndex(i);
        });
        return btn;
      }));
      mint.stand();
    }
    syncStageUbus(revealOpen ? revealIndex : -1);
  }
  function syncStageUbus(active = -1) {
    [...$('mint-ubus').children].forEach((el, i) => {
      const seen = i < pack.seen;
      el.classList.toggle('is-silhouetted', !seen);
      el.classList.toggle('is-revealed', seen);
      el.classList.toggle('is-active', i === active);
      el.disabled = busy || revealOpen && i > pack.seen;
      el.setAttribute('aria-label', seen ? `Show ${pack.items[i].model.parts.fullName}` : `Reveal ubu ${i + 1}`);
    });
  }

  function mountRevealCard(index) {
    const previousSeen = pack.seen, firstOpen = index >= previousSeen, item = pack.items[index], { serial } = item.result.certificate;
    if (firstOpen) {
      pack.seen = index + 1;
      try { savePack(); } catch (error) { pack.seen = previousSeen; throw error; }
    }
    $('reveal-progress').textContent = `${index + 1} / ${pack.items.length}`;
    // It is in the collection first, so the hearts know it is yours.
    showMintedItem(item);
    display(item.text, item.result, false);
    syncStageUbus(index);
    lightUbus(index);
    const cardStage = $('card-stage');
    cardStage.classList.remove('panning');
    cardStage.replaceChildren(tradingCard(item, { firstOpen, playSound: onMintShot(), inspect: () => display(item.text, item.result, true) }));
    cardAt = performance.now();
    $('reveal-fav').dataset.serial = serial;
    $('reveal-fav').setAttribute('aria-label', `Favorite ${ubuList.serialLabel(serial)}`);
    syncFavoriteButtons();
    $('prev-ubu').disabled = index === 0;
    $('next-ubu').disabled = index === pack.items.length - 1;
    syncMintStage();
  }
  // Go to the card of the ubu at revealIndex, once `delay` has let the camera get there.
  async function showCard(delay) {
    const seq = ++revealSeq, current = () => seq === revealSeq && pack && revealOpen;
    mint.film({ index: revealIndex, count: pack.items.length });
    lightUbus(revealIndex);
    await waitMs(delay);
    if (!current()) return;
    try { mountRevealCard(revealIndex); } catch (error) { status(`Could not save your place: ${error.message}`, true); }
  }
  // `fresh` ubus have just come out of their wrapper, from the places in `from`.
  async function beginStageReveal({ fresh = false, from = null } = {}) {
    const seq = ++revealSeq;
    revealOpen = true;
    renderStageUbus();
    syncStageUbus();
    syncMintStage();
    if (fresh) {
      const host = $('mint-ubus');
      lightUbus(-1, true);
      if (from && mint.frame) {
        const { at, d } = mint.frame.ubus(from.length);
        host.classList.add('is-emerging');
        [...host.children].forEach((el, i) => el.animate([
          { translate: `calc(-50% + ${from[i].x - at[i].x}px) calc(-50% + ${from[i].y - at[i].y}px)`, scale: from[i].size / d }, { translate: '-50% -50%', scale: 1 }
        ], { duration: 540, easing: 'cubic-bezier(.22, .85, .25, 1)', fill: 'backwards' }));
      }
      await waitMs(640);
      host.classList.remove('is-emerging');
      if (seq !== revealSeq || !pack || !revealOpen) return;
    }
    await showCard(fresh ? 340 : 260);
  }
  // Pick up a pack you left part way through.
  function resumePack() {
    if (busy || !pack) return;
    revealIndex = Math.max(0, pack.seen - 1);
    void beginStageReveal();
  }
  async function goToRevealIndex(target) {
    if (!pack || !revealOpen || target < 0 || target >= pack.items.length || target > pack.seen) return;
    window.ubuAudio?.stop();
    revealIndex = target;
    // The last ubu is back on the ice, and slides off to the side as the camera goes.
    syncStageUbus();
    $('card-stage').classList.add('panning');
    await showCard(target >= pack.seen ? 240 : 140);
    if (document.activeElement?.disabled) (target === 0 ? $('next-ubu') : $('prev-ubu')).focus();
  }

  function navigatePack(direction) {
    void goToRevealIndex(revealIndex + direction);
  }
  $('prev-ubu').addEventListener('click', () => navigatePack(-1));
  $('next-ubu').addEventListener('click', () => navigatePack(1));
  addEventListener('keydown', event => {
    if (!revealOpen || !onMintShot() || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (document.querySelector('dialog[open], :popover-open')) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      navigatePack(event.key === 'ArrowLeft' ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      $('pause-reveal').click();
    }
  });

  // Touch swipe controls across the reveal stage and trading card on mobile/tablet devices.
  const swipeArea = stage;
  let activeSwipe = null;
  swipeArea.addEventListener('pointerdown', event => {
    if (!revealOpen || !onMintShot() || event.pointerType === 'mouse' || !event.isPrimary) return;
    if (event.target?.closest?.('button')) return;
    activeSwipe = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
  });
  swipeArea.addEventListener('pointermove', event => {
    if (!activeSwipe || event.pointerId !== activeSwipe.id) return;
    const dx = event.clientX - activeSwipe.x, dy = event.clientY - activeSwipe.y;
    if (!activeSwipe.dragging && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      activeSwipe.dragging = true;
    }
    if (activeSwipe.dragging && !motionOff()) {
      const pull = Math.max(-72, Math.min(72, dx * 0.36));
      $('card-stage').style.setProperty('translate', `${pull.toFixed(1)}px 0`);
    }
  });
  const finishSwipe = (event, cancelled) => {
    if (!activeSwipe || event.pointerId !== activeSwipe.id) return;
    const dx = event.clientX - activeSwipe.x, dy = event.clientY - activeSwipe.y;
    const wasDragging = activeSwipe.dragging;
    activeSwipe = null;
    $('card-stage').style.setProperty('translate', '');
    if (cancelled || !revealOpen || !onMintShot()) return;
    if ((wasDragging || Math.abs(dx) >= 40) && Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      lastSwipeAt = performance.now();
      navigatePack(dx < 0 ? 1 : -1);
    }
  };
  swipeArea.addEventListener('pointerup', event => finishSwipe(event, false));
  swipeArea.addEventListener('pointercancel', event => finishSwipe(event, true));

  // Put the open pack's card away.
  function dropCard() {
    ++revealSeq;
    revealOpen = false;
    window.ubuAudio?.stop();
    $('card-stage').replaceChildren();
  }
  function forgetPack() {
    localStorage.removeItem(packKey);
    pack = offer = null;
    $('mint-ubus').replaceChildren();
    delete $('mint-ubus').dataset.packId;
    status('');
  }
  // All of them seen: they run off to your collection, and the next packs come out.
  async function finishPack() {
    if (!pack || pack.seen < pack.items.length || busy || performance.now() - cardAt < 350) return;
    const count = pack.items.length;
    busy = leaving = true;
    dropCard();
    syncStageUbus();
    syncMintStage();
    mint.film();
    lightUbus();
    await waitMs(430);
    sound('playPack', 'scamper', { count });
    mint.light([{ id: 'packs', alpha: .45 }]);
    if (!motionOff() && onMintShot()) mint.scamper([...$('mint-ubus').children], { w: stage.clientWidth, h: stage.clientHeight });
    await waitMs(520);
    busy = leaving = false;
    try { forgetPack(); } catch (error) { status(error.message); }
    syncMintStage();
  }
  // Leaving the page puts it all away at once.
  function closeRevealImmediate() {
    mint.film(null, { now: true });
    if (!revealOpen) return;
    dropCard();
    if (pack && pack.seen >= pack.items.length) try { forgetPack(); } catch {}
    syncMintStage();
  }
  $('pause-reveal').addEventListener('click', () => {
    if (pack && pack.seen >= pack.items.length) { void finishPack(); return; }
    dropCard();
    syncMintStage();
  });
  // Collection shares this status line except for pack-only messages.
  const status = (text, packOnly = false) => {
    $('status').textContent = text;
    if (!packOnly) collectionStatus(text);
  };
  function collectionStatus(note) { $('collection-status').textContent = note; }
  // The Collection board by what there is to show: one main key, the shelf's tools when there are ubus to look through,
  // and the views of the one on the ice. `shelf` is why the shelf is empty, if it is.
  let shelf = 'loading';
  function syncCollection() {
    const mine = Boolean(session?.owner), out = sessionChecked && !mine, bare = mine && shelf === 'empty', nothing = Boolean(out || collectionFailed || bare);
    const main = collectionFailed || out && !config.login ? 'collection-retry' : out ? 'collection-signin' : bare ? 'collection-packs' : 'play-with-ubus';
    for (const id of ['collection-retry', 'collection-signin', 'collection-packs', 'play-with-ubus']) $(id).hidden = id !== main;
    $('collection-packs').querySelector('.block').textContent = ubuStarter.bonus() ? 'Open your Bonus Pack' : 'Open packs';
    $('collection-tools').hidden = !mine || bare || Boolean(collectionFailed) && !ubuList.items().length;
    $('ubus').hidden = out;
    for (const tab of iceTabs) { tab.hidden = nothing && !picked; tab.disabled = !picked; }
    $('collection-open').hidden = $('collection-empty').hidden = !iceTabs[0].hidden;
    if (onIce()) closeUp.hidden = !picked;
  }
  $('collection-retry').onclick = () => { void (sessionChecked ? collection({ refresh: true }) : bootMint()); };

  // ---- An ubu up close: its card, stats, token and sound. Collection has it on the ice, beside the shelf it was picked
  // from. Anywhere else it opens in a dialog. ----
  const viewer = $('viewer'), closeUp = $('viewer-display'), iceTabs = [...document.querySelectorAll('.shelf-tabs [data-view]')];
  const VIEWS = { card: 'viewer-card-stage', ubu: 'viewer-stats-stage', token: 'viewer-token-stage', sound: 'viewer-sound-stage' };
  const onCollection = () => !document.querySelector('main[data-screen="collection"]').hidden, onIce = () => closeUp.parentElement === $('collection-world');
  // Each keeps the view it was left on.
  const leftOn = { ice: 'card', dialog: 'ubu' };
  const viewNow = () => leftOn[onIce() ? 'ice' : 'dialog'];
  // What is on the ice: a serial, or the text of a file that isn't in your collection.
  let picked = null;
  function placeCloseUp(ice) {
    const host = ice ? $('collection-world') : viewer.querySelector('.viewer-body');
    if (closeUp.parentElement !== host) host.append(closeUp);
    for (const [view, id] of Object.entries(VIEWS)) $(id).setAttribute('aria-labelledby', (ice ? 'ice-' : 'view-') + view);
    closeUp.hidden = false;
  }
  // The ice always has one of your ubus on it: the last one picked, or else the first on the shelf.
  function fillIce() {
    if (!onCollection() || viewer.open) return;
    const isOn = onIce() && picked && (current?.serial ?? current?.text) === picked, item = ubuList.get(picked) ?? (isOn ? null : collectionList.shownItems().find(item => item.certificate));
    if (!isOn && item?.certificate) display(item.certificate, item.result, true);
    syncCollection();
  }
  function clearIce() {
    clearCoinTimer();
    window.ubuAudio?.stop();
    // A file that isn't yours is gone once you leave.
    if (picked && !ubuList.get(picked)) picked = null;
  }
  // The next ubu on the shelf is dealt onto the ice from that side.
  function deal(dir = 1) {
    if (!motionOff()) closeUp.animate([{ translate: `${dir * 2.5}rem 0`, rotate: `${dir * 2}deg`, opacity: 0 }, { translate: '0 0', rotate: '0deg', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.2, .85, .25, 1)' });
  }
  function stepIce(dir) {
    const items = collectionList.shownItems(), next = items[items.findIndex(item => item.serial === picked) + dir];
    if (!next?.certificate) return;
    display(next.certificate, next.result, true, dir);
    collectionList.ensureVisible(next.serial)?.scrollIntoView({ block: 'nearest' });
  }

  async function inspect(text) { return ubuFile.read(text, { resolveKey: ubuList.trustedKey }); }
  function editionNumber(e) { return e.supply ? e.number + '/' + e.supply : '#' + e.number; }
  async function chooseArtwork(version) {
    const previous = current;
    $('art-choice').disabled = true;
    try {
      await api('/api/edition-art', post({ serial: previous.serial, version }));
      ubuAvatar.artworkChanged(previous.serial);
      await ubuList.load({ refresh: true });
      if (current !== previous) return;
      display(previous.text, previous.result);
      if (onIce()) setViewerView(viewNow());
    } catch (error) {
      if (current === previous) $('art-version').textContent = error.message;
    } finally { $('art-choice').disabled = false; }
  }
  $('edition-toggle').onclick = () => {
    if (!current?.special) return;
    const original = Boolean(current.model.edition);
    current.model = original ? ubu.decode(ubu.fromCode(current.result.dna)) : current.special;
    $('edition-toggle').textContent = original ? 'Show edition' : 'Show original';
    $('ubunym').textContent = current.model.parts.fullName;
    window.ubuAudio?.stop();
    renderViewerVoice(current.model.voice);
    setViewerView(viewNow());
  };
  function display(text, result, open = false, dir = 1) {
    clearCoinTimer();
    const owned = result.certificate && ubuList.get(result.certificate.serial);
    const model = owned?.certificate === text && owned.model?.edition ? owned.model : ubu.decode(ubu.fromCode(result.dna));
    const r = window.rarity ? rarity.scoreRarity(model) : null;
    const ab = window.ability ? ability.scoreAbility(model) : null;
    const serial = result.certificate ? result.certificate.serial : null;
    current = { text, result, model, rarity: r, ability: ab, name: model.parts.fullName, serial };

    $('edition-details').hidden = !model.edition;
    if (model.edition) {
      current.special = model;
      current.proof = owned.edition;
      const { latest = 1, pin } = owned.artwork || {};
      const version = pin ?? latest;
      $('art-choice').hidden = latest < 2;
      $('art-version').textContent = 'Design v' + version + ' of ' + latest + (pin ? ' · Pinned' : ' · Automatic');
      $('art-older').disabled = version <= 1;
      $('art-newer').disabled = version >= latest;
      $('art-latest').disabled = !pin;
      $('art-older').onclick = () => chooseArtwork(version - 1);
      $('art-newer').onclick = () => chooseArtwork(version + 1);
      $('art-latest').onclick = () => chooseArtwork(null);
      $('edition-toggle').textContent = 'Show original';
      const e = model.edition;
      $('edition-origin').textContent = [e.front || e.back ? 'Uboid' : 'Special Edition', e.release,
        editionNumber(e), e.stats === 'set' ? 'Set Stats' : 'Random Stats', 'Original ' + model.originalName].join(' · ');
    }
    $('ubunym').textContent = model.parts.fullName;
    const viewerArch = $('viewer-archetype');
    if (viewerArch) {
      const archLabel = window.ubuArchetype ? ubuArchetype.format(model) : '';
      viewerArch.textContent = archLabel;
      viewerArch.hidden = !archLabel;
    }
    const score = value => (typeof ubuList?.rarityScore === 'function' ? ubuList.rarityScore(value) : value.toFixed(2));
    const grade = document.createElement('strong'); grade.dataset.grade = model.grade; grade.textContent = model.grade;
    const parts = ['Ubuquity ', grade];
    if (ab) parts.push(` · Ability ${score(ab.percentile)} / 100`);
    if (r) {
      parts.push(' · ');
      const raritySpan = document.createElement('span');
      raritySpan.className = 'details-rarity';
      raritySpan.tabIndex = 0;
      raritySpan.dataset.tip = `${r.bits.toFixed(6)} bits`;
      raritySpan.textContent = (model.edition ? 'DNA rarity ' : 'Rarity ') + score(r.percentile) + ' / 100';
      parts.push(raritySpan);
      if (model.edition) parts.push(' · Current appearance ' + score(rarity.appearanceRarity(model).percentile) + ' / 100');
    }
    if (serial) parts.push(' · ' + ubuList.serialLabel(serial));
    $('details').replaceChildren(...parts);
    $('authenticity').textContent = result.type === 'signed' ? 'Verified mint certificate' : 'Custom · unsigned';
    $('download').hidden = false;
    window.ubuAudio?.stop();
    renderViewerVoice(model.voice);
    if (open) {
      // Collection's own dialog is only a closer look at what is on the ice.
      const ice = onCollection() && !viewer.open;
      if (onCollection()) { picked = serial ?? text; collectionList.refreshRoles(); }
      placeCloseUp(ice);
      if (ice) { syncCollection(); deal(dir); }
      else if (!viewer.open) viewer.showModal();
    }
    // Pack navigation also updates current, but only the visible stage needs a card.
    if (open || viewer.open) setViewerView(viewNow());

    syncAvatarChoice();
    $('viewer-fav').hidden = true;
    syncFavoriteButtons();
  }

  function renderViewerStats(model) {
    const container = $('viewer-stats');
    if (!container) return;
    container.replaceChildren();
    const groups = [
      ['Movement', '#76b9ef', ['impulse', 'traction', 'spin', 'curve']],
      ['Physical', '#42c66b', ['size', 'mass', 'bounciness', 'grip']],
      ['Engagement', '#ff9954', ['power', 'reach', 'strength', 'stability']],
      ['Super', '#ff7197', ['efficiency', 'synergy', 'chemistry']]
    ];
    for (const [groupName, color, keys] of groups) {
      const groupEl = document.createElement('div');
      groupEl.className = 'viewer-stat-group';
      const heading = document.createElement('h4');
      heading.textContent = groupName;
      heading.style.color = color;
      groupEl.append(heading);
      if (groupName === 'Super') {
        const row = document.createElement('div'), name = document.createElement('span'),
          bar = document.createElement('div'), fill = document.createElement('i'), val = document.createElement('b');
        row.className = 'viewer-stat-row';
        row.style.setProperty('--stat-color', color);
        name.textContent = 'Ubuquity';
        bar.className = 'viewer-stat-track';
        fill.style.width = `${(model.rating / 1023 * 100).toFixed(1)}%`;
        bar.append(fill);
        val.textContent = String(model.rating);
        const gradeTag = document.createElement('em');
        gradeTag.dataset.grade = model.grade;
        gradeTag.textContent = model.grade;
        row.append(name, bar, gradeTag, val);
        groupEl.append(row);
      }
      for (const key of keys) {
        const value = model.stats[key] ?? 127;
        const row = document.createElement('div'), name = document.createElement('span'),
          bar = document.createElement('div'), fill = document.createElement('i'), val = document.createElement('b');
        row.className = 'viewer-stat-row';
        row.style.setProperty('--stat-color', color);
        name.textContent = key[0].toUpperCase() + key.slice(1);
        bar.className = 'viewer-stat-track';
        fill.style.width = `${(value / 255 * 100).toFixed(1)}%`;
        bar.append(fill);
        val.textContent = String(value);
        row.append(name, bar, val);
        groupEl.append(row);
      }
      container.append(groupEl);
    }
  }

  function setViewerView(view) {
    if (!current) return;
    clearCoinTimer();
    window.ubuAudio?.stop();
    leftOn[onIce() ? 'ice' : 'dialog'] = view;
    for (const tab of document.querySelectorAll('[role="tab"][data-view]')) {
      const selected = tab.dataset.view === viewNow() && tab.matches('.cut') === onIce();
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    for (const [name, id] of Object.entries(VIEWS)) $(id).hidden = name !== view;
    $(VIEWS.card).replaceChildren(...(view === 'card' ? [tradingCard(current)] : []));
    $(VIEWS.token).replaceChildren(...(view === 'token' ? [tokenCoin(current.model)] : []));
    if (view === 'ubu') {
      $('preview').replaceChildren(ubuRender(current.model));
      renderViewerStats(current.model);
    }
    if (view !== 'sound') {
      viewerNoteChips.forEach(chip => chip.classList.remove('is-playing-note'));
      $('viewer-voice-tone').classList.remove('is-active');
      $('viewer-voice-fanfare').classList.remove('is-active');
    }
  }
  // Rim tones for the token's edge, matching each grade's enamel metal (satin nickel otherwise).
  const TOKEN_EDGE = { S: '#c98a55', 'S+': '#c98185', U: '#9a68c4', UBU: '#9a68c4' };
  // The token is a two-sided enamel coin: heads is the ubu, tails its oomarks. Clicking it, or
  // Flip, tosses it end over end to land on a random side.
  function tokenCoin(model) {
    const view = document.createElement('div'), tilt = document.createElement('div'), coin = document.createElement('div');
    view.className = 'token-view'; tilt.className = 'token-tilt'; coin.className = 'token-coin';
    coin.style.setProperty('--edge', TOKEN_EDGE[model.grade] || '#9fa2a2');
    const effects = [], EDGE_LAYERS = 14;
    for (let i = 0; i < EDGE_LAYERS; i++) {
      const layer = document.createElement('i'); layer.className = 'token-edge';
      layer.style.setProperty('--depth', ((i + .5) / EDGE_LAYERS - .5).toFixed(3)); coin.append(layer);
    }
    coin.append(ubuRender.token(model, tilt, effects), ubuRender.tokenBack(model, effects));
    tilt.append(coin);
    const note = document.createElement('p'), flipButton = document.createElement('button'), result = document.createElement('p');
    note.className = 'token-note'; note.textContent = "If it's heads, you live... if it's tails, you die...";
    flipButton.type = 'button'; flipButton.className = 'button quiet token-flip'; flipButton.textContent = 'Flip';
    result.className = 'token-result'; result.setAttribute('aria-live', 'polite');
    let side = 0, flipping = false;
    const flip = () => {
      if (flipping) return;
      flipping = true; flipButton.disabled = true; result.textContent = '';
      const land = Math.random() < .5 ? 0 : 1, from = side * 180, to = (4 + Math.floor(Math.random() * 2)) * 360 + land * 180;
      const duration = motionOff() ? 0 : 1400;
      window.ubuAudio?.playCoin('flick');
      const toss = coin.animate([
        { transform: `translateY(0) rotateX(${from}deg) scale(1)`, easing: 'cubic-bezier(.2, .7, .4, 1)' },
        { transform: `translateY(-42%) rotateX(${(from + to) / 2}deg) scale(1.12)`, offset: .45, easing: 'cubic-bezier(.6, 0, .8, .4)' },
        { transform: `translateY(0) rotateX(${to}deg) scale(1)`, offset: .82, easing: 'ease-out' },
        { transform: `translateY(-3%) rotateX(${to}deg) scale(1)`, offset: .9, easing: 'ease-in' },
        { transform: `translateY(0) rotateX(${to}deg) scale(1)` }
      ], { duration, fill: 'forwards' });
      clearCoinTimer();
      coinLandTimer = setTimeout(() => {
        coinLandTimer = 0;
        if (coin.checkVisibility()) window.ubuAudio?.playCoin('land');
      }, duration * .82);
      toss.onfinish = () => {
        side = land; coin.style.transform = `rotateX(${land * 180}deg)`; toss.cancel();
        flipping = false; flipButton.disabled = false;
        result.textContent = land ? 'Tails. You die.' : 'Heads. You live.';
      };
    };
    tilt.addEventListener('click', flip);
    flipButton.addEventListener('click', flip);
    view.append(tilt, note, flipButton, result);
    return view;
  }
  for (const tabs of [iceTabs, [...document.querySelectorAll('.viewer-tabs [data-view]')]]) for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => setViewerView(tab.dataset.view));
    tab.addEventListener('keydown', event => {
      let next;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      setViewerView(tabs[next].dataset.view);
      tabs[next].focus();
    });
  }

  $('close-viewer').addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', event => { if (event.target === viewer) viewer.close(); });
  // Small windows have a small rink, so what is on it can be looked at in the dialog too.
  $('viewer-larger').addEventListener('click', () => {
    leftOn.dialog = leftOn.ice;
    placeCloseUp(false);
    viewer.showModal();
    setViewerView(leftOn.dialog);
  });
  addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' || !picked || !onCollection() || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (document.querySelector('dialog:modal, :popover-open') || document.activeElement?.closest?.('[role="tab"], input, textarea, select')) return;
    event.preventDefault();
    stepIce(event.key === 'ArrowLeft' ? -1 : 1);
  });
  $('viewer-fav').addEventListener('click', () => {
    if (current?.serial) void toggleFavorite(current.serial);
  });
  $('reveal-fav')?.addEventListener('click', () => {
    const serial = $('reveal-fav').dataset.serial;
    if (serial) void toggleFavorite(serial);
  });

  let viewerNoteChips = [];

  function renderViewerVoice(voice) {
    const infoEl = $('viewer-voice-info');
    if (!infoEl) return;
    infoEl.replaceChildren();
    viewerNoteChips = [];
    if (!voice || !window.ubuAudio) return;

    const parsed = window.ubuAudio.parseVoiceInfo(voice);
    const tags = document.createElement('div');
    tags.className = 'voice-tags';

    const makeTag = (label, value) => {
      const tag = document.createElement('span');
      tag.className = 'voice-tag';
      const lbl = document.createElement('span');
      lbl.textContent = label + ':';
      const val = document.createElement('strong');
      val.textContent = value;
      tag.append(lbl, val);
      return tag;
    };

    tags.append(
      makeTag('Voice', parsed.instrument),
      makeTag('Pitch', `${parsed.rootName} (${Math.round(parsed.rootFreq)} Hz)`),
      makeTag('Scale', parsed.scale),
      makeTag('Tempo', `${parsed.tempoBpm} BPM`),
      makeTag('Groove', parsed.groove),
      makeTag('Form', parsed.phraseForm),
      makeTag('Band', parsed.backingTexture),
      makeTag('Rhythm', parsed.drumBass),
      makeTag('Harmony', parsed.harmonyProg),
      makeTag('Lead', parsed.leadExpr),
      makeTag('Stage', parsed.acousticStage)
    );
    if (parsed.hasSignatureDrop) {
      const dropTag = makeTag('Drop', parsed.signatureDrop);
      dropTag.classList.add('is-drop');
      tags.append(dropTag);
    }

    const barsWrap = document.createElement('div');
    barsWrap.className = 'fanfare-bars-wrap';
    const buildBarStrip = (label, notes, offset) => {
      const row = document.createElement('div');
      row.className = 'fanfare-notes-strip';
      const badge = document.createElement('span');
      badge.className = 'fanfare-bar-label';
      badge.textContent = label;
      row.append(badge);
      notes.forEach((note, i) => {
        const chip = document.createElement('span');
        chip.className = 'fanfare-note-chip' + (note.isRest ? ' is-rest' : '') + (offset ? ' is-answer' : '');
        chip.textContent = note.isRest ? '—' : note.name;
        chip.title = note.isRest
          ? `${label} Note ${i + 1}: Rest`
          : `${label} Note ${i + 1}: ${note.name} (${note.beats} beats)`;
        row.append(chip);
        viewerNoteChips[offset + i] = chip;
      });
      return row;
    };
    barsWrap.append(buildBarStrip('A', parsed.notes, 0));
    if (parsed.effectiveAnswerNotes?.length) {
      barsWrap.append(buildBarStrip('B', parsed.effectiveAnswerNotes, parsed.notes.length));
    }

    if (voice.clip) tags.prepend(makeTag('Custom fanfare', voice.clip.loop ? 'Loop during celebration' : 'Play once'));
    infoEl.append(tags, barsWrap);
  }

  $('viewer-voice-tone')?.addEventListener('click', () => {
    if (!current?.model?.voice || !window.ubuAudio?.getAudioContext?.()) return;
    const btn = $('viewer-voice-tone');
    btn.classList.add('is-active');
    window.ubuAudio.playVoice(current.model.voice);
    setTimeout(() => btn.classList.remove('is-active'), 400);
  });

  $('viewer-voice-fanfare')?.addEventListener('click', () => {
    if (!current?.model?.voice || !window.ubuAudio?.getAudioContext?.()) return;
    const btn = $('viewer-voice-fanfare');
    btn.classList.add('is-active');
    window.ubuAudio.playFanfare(current.model.voice, null, index => {
      viewerNoteChips.forEach((chip, i) => {
        chip.classList.toggle('is-playing-note', i === index);
      });
      if (index === -1) {
        btn.classList.remove('is-active');
      }
    });
  });

  viewer.addEventListener('close', () => {
    clearCoinTimer();
    window.ubuAudio?.stop();
    if (onCollection() && picked) { placeCloseUp(true); setViewerView(viewNow()); }
    fillIce();
  });

  async function api(path, options) {
    const f = window.ubuPlatform?.fetch || fetch;
    const response = options === undefined ? await f(path) : await f(path, options);
    const data = await response.json();
    if (!response.ok) { const error = new Error(data.error || 'The mint could not complete this request.'); error.status = response.status; throw error; }
    return data;
  }
  const post = data => ({ method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ubu-CSRF': session?.csrf || '' }, body: JSON.stringify(data) });

  // A pack's ubus join the collection as they are revealed; nothing redraws while a pick is in flight.
  const choosing = () => picking;
  const collectionList = ubuList.mount({
    surface: 'collection', toolbarHost: $('collection-toolbar'), grid: $('ubus'), scrollRoot: $('collection-scroll'), status: $('collection-status'),
    inspect: item => { display(item.certificate, item.result, true); status(''); },
    describe: item => ({ on: item.serial === picked, badge: item.serial === ubuAvatar.serial ? 'Avatar' : '' }),
    hidden: item => unseen(item.serial), paused: () => choosing() || !onCollection(),
    onEmpty: reason => {
      shelf = reason;
      if (reason) {
        const note = Object.assign(document.createElement('p'), { className: 'shelf-empty', textContent: reason === 'filtered' ? 'No ubus match. ' : collectionFailed || (reason === 'empty' ? 'No ubus yet.' : 'Loading your ubus…') });
        if (reason === 'filtered') {
          const clear = Object.assign(document.createElement('button'), { type: 'button', className: 'quiet', textContent: 'Clear filters' });
          clear.onclick = () => collectionList.clearFilters();
          note.append(clear);
        }
        $('ubus').replaceChildren(note);
      }
      syncCollection();
    }
  });
  window.addEventListener('ubu-list:change', fillIce);
  window.addEventListener('ubu:avatar', () => collectionList.refreshRoles());
  window.addEventListener('ubu:screen', event => { if (event.detail === 'collection') { collectionList.render(); fillIce(); } });
  window.showUbuViewer = serial => {
    const item = ubuList.get(serial);
    if (item?.certificate) display(item.certificate, item.result, true);
  };

  function showMintedItem(item) {
    const serial = item.result.certificate.serial;
    const old = ubuList.get(serial);
    if (old?.certificate === item.text) { collectionList.render(); return; }
    ubuList.add({
      serial, edition: item.edition, artwork: item.artwork, certificate: item.text, result: item.result, model: item.model,
      ability: item.ability || (window.ability ? ability.scoreAbility(item.model) : null), rarity: item.rarity, issuedAt: item.result.certificate.issuedAt, favorite: old?.favorite || false
    });
  }

  function collectionDown(why) {
    collectionFailed = why;
    collectionStatus(ubuList.items().length ? why : ''); // With nothing on the shelf, it is said there.
    collectionList.render(); // Nothing is loading any more.
    syncCollection();
  }

  async function collection({ refresh = false } = {}) {
    if (choosing()) return;
    collectionFailed = '';
    collectionStatus('');
    try {
      await ubuList.load({ refresh });
      collectionList.render();
    } catch (error) {
      collectionDown('Could not load your ubus: ' + error.message);
    }
    fillIce();
    syncCollection();
  }

  async function openImportedUbuBytes(bytes) {
    try {
      if (bytes.byteLength > ubuFile.MAX_BYTES) throw new Error('A .ubu file must contain 1–1024 bytes.');
      const result = await inspect(bytes);
      display(new TextDecoder().decode(bytes), result, true);
      if (session?.owner) status('');
    } catch (error) {
      if (session?.owner) status(error.message);
      else void gameUi.confirm({ title: 'Could not open .ubu file', message: error.message, confirmLabel: 'OK', cancelLabel: null });
    }
  }

  async function handleImportFile(event) {
    const file = event.target.files[0]; if (!file) return;
    try {
      if (file.size > ubuFile.MAX_BYTES) throw new Error('A .ubu file must contain 1–1024 bytes.');
      await openImportedUbuBytes(new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      if (session?.owner) status(error.message);
      else void gameUi.confirm({ title: 'Could not open .ubu file', message: error.message, confirmLabel: 'OK', cancelLabel: null });
    } finally { event.target.value = ''; }
  }
  for (const id of ['import', 'recovery-import']) {
    $(id)?.addEventListener('change', handleImportFile);
  }
  window.addEventListener('ubu:import-ubu-bytes', event => {
    if (event.detail?.bytes) void openImportedUbuBytes(event.detail.bytes);
  });

  $('download').onclick = () => downloadProof(false);
  $('edition-proof').onclick = () => downloadProof(true);
  function downloadProof(edition) {
    if (!current || (edition && !current.proof)) return;
    const blob = new Blob([edition ? JSON.stringify(current.proof) : current.text], { type: 'application/json' });
    const filename = current.name.replace(/[^\p{L}\p{N}_-]/gu, '-') + (edition ? '.edition.json' : '.ubu');
    if (window.ubuPlatform?.isNative && window.ubuPlatform.exportFile) {
      void window.ubuPlatform.exportFile(blob, filename).catch(() => {});
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = filename;
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function resetChoiceCards() {
    for (const view of choiceViews) {
      view.host.classList.remove('selected', 'swiped-left', 'swiped-right', 'is-opening');
      view.scene?.reset();
    }
  }
  function showChoices(data) {
    offer = data; busy = false;
    resetChoiceCards();
    choiceViews.forEach(({ host, button, scene }, i) => {
      const option = data.choices[i], charge = packChargeOf(option), special = option.hints.some(h => h.textured);
      scene?.setHints(option.type, option.hints, charge);
      host.classList.toggle('special', special);
      host.classList.toggle('charged', charge > 0);
      host.style.setProperty('--charge-stage', String(charge));
      button.setAttribute('aria-label', `Pack ${i + 1}: backgrounds ${option.hints.map(h => h.background).join(', ')}${special ? '; special finish in pack' : '; matte finishes'}${charge > 0 ? `; charged stage ${charge} of 5` : ''}`);
    });
    syncMintStage();
    // Dealt from above, one after the other.
    if (!motionOff()) choiceViews.forEach(({ host }, i) => host.animate([
      { transform: `translateY(-40vh) rotate(${(i - 1) * 14}deg)`, opacity: 0 }, { transform: 'translateY(.375rem) scale(1.03)', opacity: 1, offset: .72 }, { transform: 'none', opacity: 1 }
    ], { duration: 520, delay: i * 95, easing: 'cubic-bezier(.2, .8, .3, 1)', fill: 'backwards' }));
    sound('playPack', 'deal');
  }
  async function acceptPack(data) {
    pack = await readPack(data.certificates);
    try { savePack(); } catch (error) { pack = null; throw error; }
    localStorage.removeItem(pendingKey); localStorage.removeItem(pendingKey + ':choice');
    offer = null;
  }
  const requestId = () => {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };
  async function loadChoices() {
    if (busy || !session?.owner || pack || !ubuStarter.status || ubuStarter.bonus()) return;
    busy = true; retry = null; syncMintStage();
    try {
      const request = localStorage.getItem(pendingKey) || requestId();
      localStorage.setItem(pendingKey, request);
      let savedChoice = null;
      try { savedChoice = JSON.parse(localStorage.getItem(pendingKey + ':choice') || 'null'); } catch {}
      status('');
      const data = await api('/api/packs', post({ request }));
      if (data.completed) await acceptPack(await api('/api/mint', post({ request: data.request })));
      else if (savedChoice?.request === data.request && typeof savedChoice.choice === 'string' &&
          data.choices?.some(c => c.choice === savedChoice.choice)) {
        await acceptPack(await api('/api/mint', post({ request: data.request, choice: savedChoice.choice })));
      } else {
        localStorage.setItem(pendingKey, data.request);
        localStorage.removeItem(pendingKey + ':choice');
        showChoices(data);
      }
      collectionList.render();
    } catch (error) {
      outOfPacks = error.message === 'Lifetime mint limit reached.';
      if (outOfPacks) {
        localStorage.removeItem(pendingKey);
        localStorage.removeItem(pendingKey + ':choice');
      } else {
        retry = loadChoices;
        status(error.message);
      }
    }
    busy = false;
    if (!offer) syncMintStage();
  }
  async function selectPack(index) {
    if (busy || revealOpen || pack || !offer) return;
    const option = offer.choices[index], view = choiceViews[index], selection = { request: offer.request, choice: option.choice }, charge = packChargeOf(option);
    busy = picking = true; opening = view;
    // The others leave the page, and the picked one and its light go to the middle.
    choiceViews.forEach(({ host }, i) => host.classList.add(i === index ? 'selected' : i < index ? 'swiped-left' : 'swiped-right'));
    mint.light([{ id: 'pack-' + index, on: 'packs', size: 1 + .05 * charge, color: packSpotColor(option) }]);
    syncMintStage();
    sound('playPack', 'pick');
    try {
      localStorage.setItem(pendingKey + ':choice', JSON.stringify(selection));
      const [data] = await Promise.all([api('/api/mint', post(selection)), waitMs(420)]);
      await acceptPack(data);
      picking = false;
      // The lamps go out for a charged one, which lights the ice by itself.
      if (charge) mint.light([{ id: 'charge', on: 'packs', size: .7 + .06 * charge, alpha: .5 + .07 * charge, color: VOLT_HEX, glow: true }]);
      await unwrap(view);
    } catch (error) {
      // Ask what became of it, and never send a second choice by itself. One that went through is found by its request.
      offer = opening = null;
      status(error.message + ' Try again to recover your pack.');
    }
    busy = picking = false;
    resetChoiceCards();
    syncMintStage();
    collectionList.render();
  }

  let sessionChecked = false;
  function renderSignedOut() {
    const panel = $('signed-out-panel');
    const path = location.pathname;
    const screen = path === '/mint' ? 'mint' : path === '/collection' ? 'collection' : null;
    panel.hidden = !sessionChecked || Boolean(session?.owner) || !screen;
    if (panel.hidden) return;
    // On Collection the board has the sign-in key.
    const minting = screen === 'mint', host = minting ? stage : $('collection-scroll');
    if (panel.parentElement !== host) host.append(panel);
    $('signed-out-message').textContent = !config.login ? 'Sign-in is unavailable here.' : minting ? '' : 'Sign in with Discord to see your ubus.';
    $('signed-out-signin').hidden = !config.login || !minting;
    for (const id of ['signed-out-signin', 'collection-signin']) {
      $(id).href = '/auth/discord?return=' + encodeURIComponent(path);
      $(id).onclick = config.login ? event => window.openDiscordLogin(event) : null;
    }
  }
  window.addEventListener('ubu:before-screen', event => {
    if (event.detail !== 'mint') closeRevealImmediate();
    if (event.detail !== 'collection') clearIce();
  });
  window.addEventListener('ubu:screen', event => {
    renderSignedOut();
    if (event.detail !== 'mint') closeRevealImmediate();
    else syncMintStage();
  });

  $('home-pack').querySelector('button').addEventListener('click', async () => {
    if (busy || !await window.navigateUbuScreen('/mint')) return;
    await window.ubuStageReady();
    if (location.pathname === '/mint') void openBonus();
  });
  window.addEventListener('ubu:starter', () => { syncCollection(); if (sessionChecked) syncMintStage(); });

  const redeemDialog = $('redeem-dialog'), codeInput = $('redeem-input'), submitCode = $('redeem-submit');
  let linkedReady = false;
  let linkedCode = location.pathname === '/mint' ? new URLSearchParams(location.hash.slice(1)).get('redeem') : null;
  if (linkedCode) history.replaceState(history.state,'',location.pathname+location.search);
  const printCanvas = $('redeem-print');
  let preview = null, printed;
  function openLinkedCode() {
    if (!linkedCode || !packKey || pack || busy || revealOpen || !session?.owner || location.pathname !== '/mint') return;
    $('redeem-code').click();
    if (!redeemDialog.open) return;
    codeInput.value = linkedCode; linkedCode = null;
    $('redeem-form').requestSubmit();
  }
  $('redeem-code').onclick = () => {
    if (busy || pack || !session?.owner) return;
    preview = null;
    codeInput.value = '';
    codeInput.hidden = false;
    submitCode.textContent = 'Check code';
    $('redeem-title').textContent = 'Redeem a pack';
    $('redeem-note').textContent = '';
    $('redeem-wrapper').hidden = printCanvas.hidden = $('redeem-collection').hidden = true;
    redeemDialog.showModal();
    codeInput.focus();
  };
  $('redeem-close').onclick = () => redeemDialog.close();
  redeemDialog.onclose = () => { codeInput.value = ''; preview = null; printed?.reset(); };
  redeemDialog.onkeydown = e => { if (e.key === 'Escape' && busy) e.preventDefault(); };
  redeemDialog.oncancel = e => { if (submitCode.disabled) e.preventDefault(); };
  $('redeem-form').onsubmit = async event => {
    event.preventDefault();
    if (busy || pack || !session?.owner || submitCode.disabled) return;
    $('redeem-collection').hidden = true;
    const gen = sessionGeneration, opens = Boolean(preview), wrapped = preview?.wrapped;
    submitCode.disabled = $('redeem-close').disabled = codeInput.readOnly = true;
    $('redeem-note').textContent = opens ? 'Opening…' : 'Checking…';
    busy = true;
    try {
      const result = await api('/api/redeem', post({ code: codeInput.value, open: opens, version: preview?.version }));
      if (gen !== sessionGeneration) return;
      if (!opens) {
        preview = result;
        $('redeem-title').textContent = result.name;
        codeInput.hidden = true;
        const wrapper = $('redeem-wrapper'), image = wrapper.querySelector('img');
        wrapper.hidden = false;
        image.hidden = true;
        if (result.print) {
          try {
            const prepared = await ubuPrint.prepare(result.print,result.name);
            if (gen !== sessionGeneration || !redeemDialog.open) return;
            printCanvas.hidden = false;
            printed ||= createPackScene(printCanvas);
            printed.setPrint(prepared, result.count);
            preview.wrapped = prepared;
            wrapper.hidden = true;
          } catch { printCanvas.hidden = true; }
        }
        if (!wrapper.hidden && (result.poster || result.wrapper)) {
          const src = await ubuEditions.artwork(result.poster || result.wrapper);
          if (gen !== sessionGeneration) return;
          if (src) { image.src = src; image.hidden = false; }
        }
        $('redeem-note').textContent = result.count + (result.count === 1 ? ' collectible' : ' collectibles') + ' · Opening uses this code.';
        submitCode.textContent = 'Open pack';
      } else {
        const opened = await readPack(result.certificates, 0, result.editions, result.artwork);
        if (gen !== sessionGeneration) return;
        pack = opened;
        try { savePack(); } catch (error) { pack = null; throw error; }
        redeemDialog.close();
      }
    } catch (error) {
      $('redeem-note').textContent = error.message;
      $('redeem-collection').hidden = !error.message.includes('already opened');
      if (opens && !pack) {
        preview = null; submitCode.textContent = 'Check code'; codeInput.hidden = false;
        printCanvas.hidden = $('redeem-wrapper').hidden = true;
      }
      if (opens) void collection({ refresh: true });
    } finally {
      submitCode.disabled = $('redeem-close').disabled = codeInput.readOnly = false;
      if (gen === sessionGeneration) { busy = false; if (!opens || !pack) syncMintStage(); }
    }
    if (opens && pack && gen === sessionGeneration) await openSpecial(wrapped);
  };
  // It opens on the stage like any other, in the wrapper that was made for it. Packs that were dealt are dealt again after it.
  async function openSpecial(wrapped) {
    status('');
    offer = null; revealIndex = 0;
    if (!wrapped) { if (onMintShot()) await beginStageReveal({ fresh: true, from: null }); else syncMintStage(); return; }
    const view = opening = wrapped.d.shape === 'starter' ? bonusPack : choiceViews[1], { host, scene } = view;
    busy = true;
    choiceViews.forEach((other, i) => other.host.classList.add(other === view ? 'selected' : i ? 'swiped-right' : 'swiped-left'));
    host.classList.remove('special', 'charged');
    if (view === bonusPack) host.dataset.count = 1;
    scene?.setPrint(wrapped, pack.items.length);
    mint.light([{ id: 'packs' }]);
    syncMintStage();
    if (!motionOff()) await host.animate([{ opacity: 0, scale: .5 }, { opacity: 1, scale: 1 }], { duration: 420, easing: 'cubic-bezier(.2, 1.3, .4, 1)' }).finished.catch(() => {});
    await unwrap(view);
    if (view === bonusPack) dressBonus(scene);
    resetChoiceCards();
  }
  function resetAccountState() {
    redeemDialog.close();
    clearCoinTimer();
    dropCard();
    pack = offer = opening = retry = current = picked = null;
    leaving = outOfPacks = picking = busy = false;
    collectionFailed = '';
    packKey = pendingKey = '';
    revealIndex = 0;
    shelf = 'loading';
    resetChoiceCards();
    bonusPack.host.classList.remove('is-opening');
    bonusPack.scene?.reset();
    $('mint-ubus').replaceChildren();
    delete $('mint-ubus').dataset.packId;
    mint.film(null, { now: true });
    status('');
    syncCollection();
    syncMintStage();
  }

  let sessionGeneration = 0;
  async function handleSession(s) {
    const gen = ++sessionGeneration;
    const prevOwner = session?.owner || null;
    const nextOwner = s?.owner || null;
    // The first check after loading must not close a .ubu file already opened.
    if (prevOwner && prevOwner !== nextOwner && viewer.open) viewer.close();
    if (prevOwner !== nextOwner || !nextOwner) resetAccountState();
    session = s?.owner ? s : null;
    sessionChecked = true;
    renderSignedOut();
    syncCollection();
    if (session?.owner) {
      pendingKey = `ubumint:pending:${config.mint}:${session.owner}`;
      packKey = `ubumint:reveal:${config.mint}:${session.owner}`;
      const saved = localStorage.getItem(packKey);
      if (saved) {
        try {
          const data = JSON.parse(saved);
          const restored = await readPack(data.certificates, data.seen, data.editions, data.artwork);
          if (gen !== sessionGeneration) return;
          pack = restored;
          if (!restored.items[0].edition) {
            localStorage.removeItem(pendingKey);
            localStorage.removeItem(pendingKey + ':choice');
          }
        } catch {
          pack = null;
          localStorage.removeItem(packKey);
        }
      } else {
        pack = null;
      }
      if (gen !== sessionGeneration) return;
      syncMintStage();
      if (linkedCode && pack) status('Finish your current pack to continue with the redemption link.');
      if (config.ready) {
        try { await migrateBrowserFavorites(); } catch (error) { if (gen === sessionGeneration) status('Could not migrate browser favorites: ' + error.message); }
        if (gen !== sessionGeneration) return;
        await ubuStarter.refresh().catch(error => { if (gen === sessionGeneration) status(error.message); });
        if (gen !== sessionGeneration) return;
        syncMintStage();
        await collection();
      } else {
        syncMintStage();
        collectionDown('The collection is unavailable right now.');
      }
    } else {
      syncMintStage();
    }
  }

  // Who is here means nothing before the mint has said what it is. bootMint looks for itself then.
  let booted = false;
  window.addEventListener('ubu:session', event => {
    const next = event.detail;
    if (!booted) return;
    if (next?.owner && (!session?.owner || session.owner !== next.owner)) {
      void handleSession(next).catch(error => status(error.message));
    } else if (next?.owner) {
      session = next; // A new Activity launch renews the CSRF token.
    } else if (!next?.owner && session?.owner) {
      void handleSession(null).catch(() => {});
    }
  });

  async function bootMint() {
    retry = null;
    try {
      config = await ubuList.config();
      let initialSession = window.getUbuSession?.() || null;
      if (window.ubuActivity && !initialSession?.owner) {
        try { initialSession = await window.ubuActivity.signIn(); } catch {}
      } else if (config.login && !initialSession) {
        initialSession = await (window.checkUbuSession ? window.checkUbuSession(false) : api('/api/session'));
      }
      booted = true;
      await handleSession(initialSession);
      linkedReady = true;
      openLinkedCode();
    } catch {
      status('Could not connect to the mint.');
      retry = bootMint;
      collectionDown('Could not connect to the mint.');
      syncMintStage();
    }
  }
  collectionList.render();
  void bootMint();
})();
