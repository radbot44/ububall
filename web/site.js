'use strict';
(() => {
  const $ = id => document.getElementById(id);
  // The Mint's page. ububall-mint.js knows where everything on it stands, and runs its lights and its camera.
  const stage = $('mint-stage'), mint = ububallMint;
  const { tradingCard, motionOff, isMaterialItem, makeMaterialSparkles, editionNumber } = ubuCard;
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
  function silhouetteSpotColor(item) {
    const charged = isChargedItem(item), material = isMaterialItem(item);
    if (charged && material) return '#d9ecff';
    if (charged) return '#8ec0ff';
    if (material) return '#fff0c2';
    return '#ffecd2';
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
    try { scene = createPackScene(canvas, { across, rinkView: mint.rinkView }); } catch {}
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
    button.addEventListener('click', event => {
      if (opening === bonusPack) { if (!event.detail) scene?.tap(false); return; }
      if (session?.owner) void openBonus(); else $('signed-out-signin').click();
    });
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
    const view = { host, button, canvas, scene: sceneOf(button, PACK_UNITS, `Pack ${i + 1}`) };
    let pressed = -1;
    button.addEventListener('pointerdown', event => {
      if (!opening && event.isPrimary) pressed = choiceViews.findLastIndex(pack => onWrapper(pack, event));
    });
    button.addEventListener('click', event => {
      if (opening === view) { if (!event.detail) view.scene?.tap(false); return; }
      const choice = event.detail === 0 ? i : pressed;
      pressed = -1;
      if (choice >= 0) void selectPack(choice);
    });
    return view;
  });
  // The square canvases overlap. Sample the ink front to back once at press time,
  // undoing the tilt and hover scale of each centred square.
  function onWrapper({ host, button, canvas, scene }, event) {
    if (!scene) return event.target === button;
    const box = canvas.getBoundingClientRect();
    if (!box.width || event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top || event.clientY >= box.bottom) return false;
    const tilt = el => parseFloat(getComputedStyle(el).rotate) || 0;
    const angle = (tilt(host) + tilt(button)) * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
    const x = event.clientX - box.left - box.width / 2, y = event.clientY - box.top - box.height / 2;
    const pixels = canvas.width * (Math.abs(c) + Math.abs(s)) / box.width;
    // The displayed edge blends neighbouring pixels, including translucent cellophane.
    const u = (canvas.width - 1) / 2 + (x * c + y * s) * pixels;
    const v = (canvas.height - 1) / 2 + (y * c - x * s) * pixels;
    const left = Math.floor(u), top = Math.floor(v), dx = u - left, dy = v - top;
    const rgba = canvas.getContext('2d').getImageData(left, top, 2, 2).data;
    const row = i => rgba[i] * (1 - dx) + rgba[i + 4] * dx;
    return row(3) * (1 - dy) + row(11) * dy > 32;
  }
  // Sounds need a page gesture first; packs dealt on page load, or while another screen is up, stay silent.
  const sound = (kind, name, opts) => { if (navigator.userActivation?.hasBeenActive && onMintShot()) window.ubuAudio?.[kind]?.(name, opts); };

  // Take the wrapper off, then bring its ubus out onto the stage.
  async function unwrap(view) {
    const { host, scene } = view;
    host.classList.add('is-opening');
    const done = scene?.play(pack.items.length, pack.items.map(item => item.model), {
      silhouette: true, key: $('mint'), fidget: $('mint-fidget'), onAction: syncMintStage
    });
    syncMintStage();
    // The wrapper already has its own animation. Build each verified face between frames,
    // so several cold procedural finishes don't all land on the handoff to the ice.
    const prepared = [], openingPack = pack;
    function prepareFace() {
      if (opening !== view || openingPack !== pack || !onMintShot()) return;
      prepared.push(ubuRender(pack.items[prepared.length].model, 'mint-ubu-svg'));
      if (prepared.length < pack.items.length) requestIdleCallback(prepareFace);
    }
    if (done && !motionOff() && window.requestIdleCallback) requestIdleCallback(prepareFace);
    if (done) prepareOpening();
    await done;
    if (opening !== view || openingPack !== pack) return; // Signed out or changed packs meanwhile.
    const from = motionOff() ? null : scene?.ubusOut(pack.items.length);
    revealIndex = 0;
    status('');
    busy = false; opening = null;
    const revealed = onMintShot() ? beginStageReveal({ fresh: true, from, prepared }) : syncMintStage();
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
  const BONUS_SOURCE = { signup: 'Sign-up', tour: 'Tour', daily: 'Daily' };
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
    const action = show === 'open' && opening?.scene?.action;
    $('mint-fidget').hidden = $('mint-hint').hidden = !action;
    $('mint-hint').textContent = action ? opening.scene.hint : '';
    bonusPack.button.disabled = busy && !(opening === bonusPack && action) || show === 'in' && !config.login;
    bonusPack.button.setAttribute('aria-label', show === 'in' ? 'Sign in with Discord' : bonus.length ? `Open your ${BONUS_SOURCE[bonus[0]].toLowerCase()} Bonus Pack` : 'Open your Bonus Pack');
    $('pack-choices').hidden = !(show === 'pick' && offer || choiceViews.includes(opening));
    for (const view of choiceViews) view.button.disabled = show === 'pick' ? busy || !offer : !(opening === view && action);
    if (action) opening.button.setAttribute('aria-label', opening.scene.hint);
    $('mint-ubus').hidden = !(show === 'half' || show === 'reveal' || leaving || revealOpen);
    $('mint-reveal').hidden = $('pause-reveal').hidden = $('reveal-fav').hidden = show !== 'reveal';

    const [number, words] = show === 'bonus' ? [bonus.length, bonus.length === 1 ? 'pack' : 'packs'] : show === 'pick' ? ['', 'Pick a pack'] : show === 'reveal' ? [revealIndex + 1, 'of ' + pack.items.length] : show === 'half' ? [pack.items.length - pack.seen, 'left'] : ['', 'Ubu Mint'];
    // What is on its way out keeps its words.
    if (show !== 'open' && show !== 'wait') {
      $('pack-title').firstElementChild.textContent = number; $('pack-title').lastElementChild.textContent = words;
      // List the waiting rewards in the same order the packs open.
      $('pack-subtitle').textContent = show !== 'bonus' ? '' : bonus.length === 1 ? BONUS_SOURCE[bonus[0]] + ' Bonus Pack' : bonus.map(kind => BONUS_SOURCE[kind]).join(' · ');
    }
    const label = show === 'bonus' ? ['Open', openBonus] : action ? [action, () => opening.scene.tap()] : show === 'half' ? ['Continue', resumePack] : again ? ['Try again', again]
      : show === 'reveal' ? revealIndex < pack.items.length - 1 ? ['Next', () => navigatePack(1)] : ['Done', finishPack] : null;
    act = label?.[1] ?? null;
    if (label) $('mint').querySelector('.block').textContent = label[0];
    $('mint').hidden = !label;
    $('edition-actions').hidden = !owner || !packKey || Boolean(pack);
    $('edition-admin').hidden = !session?.admin || window.ubuPlatform?.isNative;
    if (show === 'bare' && sessionChecked && !$('status').textContent) status(outOfPacks ? 'Regular pack limit reached.' : !config.ready ? 'Minting closed' : config.lifetimeLimit ? '' : 'Regular packs are closed.', true);
    else if (was === 'bare' && show !== 'bare') status('', true);
    syncFaces(show);

    if (show === 'half') { renderStageUbus(); lightUbus(); prepareOpening(); }
    else if (show === 'pick' && offer) lightChoices();
    else if (show !== 'open' && show !== 'reveal') mint.light([{ id: 'packs', alpha: show === 'bonus' || show === 'in' ? 1 : .45 }]);
    if (show !== 'open' && show !== 'reveal') mint.film();
    if (show === 'bonus' && was === 'open' && !motionOff()) $('bonus-pack').animate([{ opacity: 0, scale: .9 }, { opacity: 1, scale: 1 }], { duration: 380, easing: 'ease-out' });
    // The keyboard goes on to what comes next when what it was on goes away.
    const focused = document.activeElement;
    if (was !== 'wait' && gameUi.byKeys() && onMintShot() && (focused === document.body || stage.contains(focused) && (focused.inert || !focused.checkVisibility({ visibilityProperty: true }))))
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
    // Don't spend a frame drawing the previous pack while a saved reveal is still loading.
    if (show === 'wait' || show === 'open' || show === 'half') return;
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
      else if (!seen && face.firstElementChild) face.replaceChildren(); // Same serials can already be in the collection.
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
  // ---- The open pack's ubus on the stage, and going through their cards one by one. ----
  function renderStageUbus(prepared) {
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
        btn.append(prepared?.[i] ?? ubuRender(item.model, 'mint-ubu-svg'));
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
      // In close-up only the two neighbours are in view. The face strip marks the current ubu.
      el.inert = revealOpen && Math.abs(i - revealIndex) !== 1;
      el.disabled = busy || revealOpen && i > pack.seen;
      el.setAttribute('aria-label', seen ? `Show ${pack.items[i].model.parts.fullName}` : `Reveal ubu ${i + 1}`);
    });
  }

  function makeCard(item, firstOpen) {
    return ubuCard.prepareCard(item, { firstOpen, swiped: () => performance.now() - lastSwipeAt < 90,
      inspect: () => display(item.text, item.result, true) });
  }

  // Paint one verified card in small steps. The first material covers the shared foil
  // and glass too, even if a matte card comes first. Never make the reveal wait for it.
  let preparing = null, paintedCard = false, paintedMaterial = false;
  function cancelPreparation() {
    preparing?.host.remove();
    preparing = null;
  }
  function prepareOpening() {
    if (paintedMaterial || !pack || !onMintShot() || motionOff() || !window.requestIdleCallback) return;
    const from = Math.max(0, pack.seen - 1);
    const item = pack.items.slice(from).find(isMaterialItem) || (!paintedCard && pack.items[from]);
    if (!item || preparing?.item === item) return;
    cancelPreparation();
    const host = document.createElement('div');
    host.className = 'card-stage mint-preparing';
    host.inert = true;
    host.setAttribute('aria-hidden', 'true');
    const job = preparing = { host, item, pack };
    function schedule() {
      if (preparing === job) requestIdleCallback(next);
    }
    function next() {
      if (preparing !== job) return;
      if (job.pack !== pack || !onMintShot() || motionOff()) return cancelPreparation();
      try {
        if (!job.card) {
          job.card = makeCard(item, pack.items.indexOf(item) >= pack.seen);
          job.steps = job.card.warm(host);
          stage.append(host);
        }
        // Multiple idle callbacks can land in the same frame. Space out the raster work.
        if (job.steps.next().done) host.remove();
        else setTimeout(schedule, 16);
      } catch {
        // Discard a partial render. Mounting can still build the card the usual way.
        cancelPreparation();
      }
    }
    schedule();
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
    // Inspect builds the viewer on demand. Don't decode and lay out its hidden copy on every swipe.
    if (viewer.open) display(item.text, item.result);
    else {
      current = null; // Keep the Collection pick, but replay its card when returning there.
      window.ubuAudio?.stop();
    }
    syncStageUbus(index);
    lightUbus(index);
    const cardStage = $('card-stage');
    cardStage.classList.remove('panning');
    const prepared = preparing?.item === item && preparing.card;
    if (preparing?.item === item) cancelPreparation();
    cardStage.replaceChildren((prepared || makeCard(item, firstOpen)).open(onMintShot()));
    paintedCard = true;
    paintedMaterial ||= isMaterialItem(item);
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
    // Start the strip thumbnail during the pan. syncFaces still reveals it only after savePack succeeds.
    if (revealIndex >= pack.seen && !motionOff()) void ubuRender.sprite(pack.items[revealIndex].model, 128);
    // Creating the audio context can block the first card. Start it during
    // the pan, leaving the actual sound synchronized to the saved reveal.
    if (!paintedCard && onMintShot() && !motionOff() && (revealIndex >= pack.seen || isMaterialItem(pack.items[revealIndex]))) {
      window.requestIdleCallback?.(() => {
        if (!current() || paintedCard || !onMintShot()) return;
        try { window.ubuAudio?.getAudioContext?.(); } catch { /* Sound is optional. */ }
      });
    }
    await waitMs(delay);
    if (!current()) return;
    try { mountRevealCard(revealIndex); } catch (error) { status(`Could not save your place: ${error.message}`, true); }
  }
  // `fresh` ubus have just come out of their wrapper, from the places in `from`.
  async function beginStageReveal({ fresh = false, from = null, prepared } = {}) {
    const seq = ++revealSeq;
    revealOpen = true;
    renderStageUbus(prepared);
    syncStageUbus();
    syncMintStage();
    if (fresh) {
      const host = $('mint-ubus');
      mint.film();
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
    cancelPreparation();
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
    cancelPreparation();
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
    $('open-another').hidden = !out || !picked || !onCollection();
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
  let picked = null, preferred = null;
  function placeCloseUp(ice) {
    const host = ice ? $('collection-world') : viewer.querySelector('.viewer-body');
    if (closeUp.parentElement !== host) host.append(closeUp);
    for (const [view, id] of Object.entries(VIEWS)) $(id).setAttribute('aria-labelledby', (ice ? 'ice-' : 'view-') + view);
    closeUp.hidden = false;
  }
  // Keep a deliberate pick across filters. A temporary match never takes its place.
  function fillIce() {
    if (!onCollection() || viewer.open) return;
    const isOn = onIce() && picked && (current?.serial ?? current?.text) === picked;
    if (isOn && !preferred) return syncCollection(); // Inspecting a local file.
    const shown = collectionList.shownItems();
    const match = serial => serial && shown.find(item => item.serial === serial && item.certificate);
    const item = match(preferred) || match(picked) || shown.find(item => item.certificate);
    if (!item) {
      if (picked) { clearCoinTimer(); window.ubuAudio?.stop(); }
      picked = null;
    } else if (!isOn || picked !== item.serial) display(item.certificate, item.result, true, 0);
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
      if (onCollection()) {
        picked = serial ?? text;
        // A zero direction is the shelf refreshing, not the player picking a new ubu.
        if (dir || !preferred) preferred = owned ? serial : null;
        collectionList.refreshRoles();
      }
      placeCloseUp(ice);
      if (ice) { syncCollection(); if (dir) deal(dir); }
      else if (!viewer.open) viewer.showModal();
    }
    if (open || viewer.open) setViewerView(viewNow());

    syncAvatarChoice();
    $('viewer-fav').hidden = true;
    syncFavoriteButtons();
  }

  function renderViewerStats(model, container = $('viewer-stats')) {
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
    // Tall phones have room below the artwork for the numbers at reading size.
    if (view === 'card' && !onIce()) {
      const stats = document.createElement('div');
      stats.className = 'viewer-stats';
      renderViewerStats(current.model, stats);
      $(VIEWS.card).append(stats);
    }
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
    let side = 0;
    const flip = () => {
      // A native disabled button loses keyboard focus during the toss.
      if (flipButton.ariaDisabled === 'true') return;
      flipButton.ariaDisabled = 'true'; result.textContent = '';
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
        flipButton.ariaDisabled = 'false';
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
    inspect: item => { display(item.certificate, item.result, true); $('import-error').textContent = ''; },
    onToolbarChange: () => { if (!ubuList.get(picked)) picked = null; },
    describe: item => ({ on: item.serial === picked, badge: item.serial === ubuAvatar.serial ? 'Avatar' : '' }),
    hidden: item => unseen(item.serial), paused: () => choosing() || !onCollection(),
    onEmpty: reason => {
      shelf = reason;
      if (reason) {
        const note = Object.assign(document.createElement('p'), { className: 'shelf-empty', textContent: reason === 'filtered' ? 'No ubus match. ' : collectionFailed || (reason === 'empty' ? 'No ubus yet.' : 'Loading your ubus…') });
        if (reason === 'filtered') {
          const clear = Object.assign(document.createElement('button'), { type: 'button', className: 'primary', textContent: 'Clear filters' });
          clear.onclick = () => {
            collectionList.clearFilters();
            if (gameUi.byKeys()) $('collection-toolbar').querySelector('.ubu-search').focus();
          };
          note.append(clear);
        }
        $('ubus').replaceChildren(note);
      }
      fillIce();
    }
  });
  window.addEventListener('ubu:avatar', () => collectionList.refreshRoles());
  window.addEventListener('ubu:screen', event => { if (event.detail === 'collection') collectionList.render(); });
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

  function importError(error) {
    if (session?.owner && onCollection()) $('import-error').textContent = error.message;
    else void gameUi.confirm({ title: 'Could not open .ubu file', message: error.message, confirmLabel: 'OK', cancelLabel: null });
  }
  async function openImportedUbuBytes(bytes, fromShelf = onCollection()) {
    try {
      if (bytes.byteLength > ubuFile.MAX_BYTES) throw new Error('A .ubu file must contain 1–1024 bytes.');
      const result = await inspect(bytes);
      if (fromShelf && !onCollection()) return;
      display(new TextDecoder().decode(bytes), result, true);
      $('import-error').textContent = '';
    } catch (error) { if (!fromShelf || onCollection()) importError(error); }
  }

  async function handleImportFile(event) {
    const file = event.target.files[0]; if (!file) return;
    try {
      if (file.size > ubuFile.MAX_BYTES) throw new Error('A .ubu file must contain 1–1024 bytes.');
      await openImportedUbuBytes(new Uint8Array(await file.arrayBuffer()), true);
    } catch (error) { if (onCollection()) importError(error); }
    finally { event.target.value = ''; }
  }
  $('open-another').onclick = () => $('recovery-import').click();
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
      const design = option.type === 'stickers' ? ubuPackWrappers.dealStickers(option.choice) : undefined;
      scene?.setHints(option.type, option.hints, charge, design);
      host.classList.toggle('special', special);
      host.classList.toggle('charged', charge > 0);
      host.style.setProperty('--charge-stage', String(charge));
      button.setAttribute('aria-label', `Pack ${i + 1}: backgrounds ${option.hints.map(h => h.background).join(', ')}${special ? '; special finish in pack' : '; matte finishes'}${charge > 0 ? `; charged stage ${charge} of 5` : ''}`);
    });
    syncMintStage();
    // Dealt from above, one after the other. Don't take taps while they cross one another.
    if (!motionOff()) choiceViews.forEach(({ host, button }, i) => {
      const duration = 520, stagger = 95;
      button.animate({ '--pack-hit': ['none', 'none'] }, duration + (choiceViews.length - 1) * stagger);
      host.animate([
        { transform: `translateY(-40vh) rotate(${(i - 1) * 14}deg)`, opacity: 0 }, { transform: 'translateY(.375rem) scale(1.03)', opacity: 1, offset: .72 }, { transform: 'none', opacity: 1 }
      ], { duration, delay: i * stagger, easing: 'cubic-bezier(.2, .8, .3, 1)', fill: 'backwards' });
    });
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
        if (data.choices.some(c => !createPackScene.types.includes(c.type))) {
          await window.loadPackWrappers();
          if (data.choices.some(c => ['stickers', 'scratch', 'peanuts'].includes(c.type))) await ubuPackWrappers.loadSkaters();
        }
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
    if (event.detail !== 'collection') {
      clearIce();
      $('import-error').textContent = '';
      $('open-another').hidden = true;
    }
  });
  window.addEventListener('ubu:screen', event => {
    // The guest prompt belongs to the departing sheet or shelf until it clears the screen.
    if (event.detail === 'arcade' && window.ubuStageReady) window.ubuStageReady().then(renderSignedOut);
    else renderSignedOut();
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
    cancelPreparation();
    redeemDialog.close();
    clearCoinTimer();
    dropCard();
    pack = offer = opening = retry = current = picked = preferred = null;
    $('import-error').textContent = '';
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
