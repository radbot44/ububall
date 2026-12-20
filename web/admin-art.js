'use strict';

// One local editor for both disc faces and the pack wrapper. Keep the selected
// File and crop per slot for re-editing, and decode only the currently open one.
function createArtworkEditor({ upload, change, bindDownload, library }) {
  const $ = id => document.getElementById(id);
  const dialog = $('crop'), canvas = $('crop-view'), slider = $('zoom'), status = $('crop-status');
  const pixels = $('crop-pixels');
  const slots = {}, pointers = new Map();
  let active, source, crop, image, saving = false;

  const faces = ['front', 'back', ...ubuEditions.reactions];
  for (const key of [...faces, 'wrapper']) {
    const host = $(key);
    const title = host.querySelector('strong').textContent;
    const picker = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true });
    const thumb = Object.assign(new Image(), { hidden: true, alt: '' });
    const caption = document.createElement('span');
    const actions = document.createElement('div');
    const button = (text, onclick) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'quiet', textContent: text, onclick });
      actions.append(b);
      return b;
    };
    const choose = button('Choose image', () => picker.click());
    button('Library', () => library(key));
    const edit = button('Edit crop', () => open(slot, slot.source, slot.crop));
    const download = button('Download PNG', null);
    bindDownload(download, key);
    const remove = button('Remove', () => {
      slot.source = slot.crop = null;
      show(null);
      change(key, null, null);
    });
    function show(src, name = '') {
      slot.serial = (slot.serial || 0) + 1;
      slot.src = src;
      slot.name = name;
      choose.textContent = name ? 'Replace' : 'Choose image';
      edit.hidden = !slot.source;
      download.hidden = remove.hidden = !name;
      thumb.hidden = !src;
      if (src) thumb.src = src;
      else thumb.removeAttribute('src');
      caption.textContent = name;
    }
    const slot = slots[key] = { key, title, show, thumb };
    picker.onchange = () => {
      const file = picker.files[0];
      picker.value = ''; // Selecting the same file again must also reopen the editor.
      if (file) open(slot, file);
    };
    host.append(picker, thumb, caption, actions);
    show(null);
  }

  async function decode(blob) {
    try { return await createImageBitmap(blob); }
    catch {
      // Some browsers support SVG in an image element only. Keep it isolated
      // as image data and export just the rendered PNG pixels.
      const data = /\.svg$/i.test(blob.name) ? new Blob([blob], { type: 'image/svg+xml' }) : blob;
      const src = URL.createObjectURL(data);
      try {
        const img = new Image();
        img.src = src;
        await img.decode();
        if (!img.width || !img.height) throw Error('Empty image.');
        return img;
      } finally { URL.revokeObjectURL(src); }
    }
  }
  async function open(slot, file, previous) {
    active = slot;
    source = file;
    crop = previous ? { ...previous } : { x: 0, y: 0, zoom: 1, turns: 0 };
    pixels.value = crop.pixels || '';
    $('crop-title').textContent = slot.title;
    $('crop-source').textContent = file.name || 'Saved crop';
    canvas.classList.toggle('round', slot.key !== 'wrapper');
    $('crop-content').hidden = true;
    status.textContent = 'Opening image…';
    enable(false);
    dialog.showModal();
    const attempt = crop;
    try {
      const blob = typeof file === 'string' ? await (await fetch(file)).blob() : file;
      const decoded = await decode(blob);
      if (crop !== attempt || !dialog.open) { decoded.close?.(); return; }
      image = decoded;
      $('crop-content').hidden = false;
      $('crop-source').textContent += ' · ' + image.width + ' × ' + image.height;
      slider.min = Math.log2(fit() / 2);
      enable(true);
      $('alignment').hidden = !ubuEditions.reactions.includes(slot.key) || !slots.front.src;
      $('overlay').checked = false;
      $('copy-crop').disabled = !slots.front.crop;
      status.textContent = '';
      redraw();
      canvas.focus({ preventScroll: true });
    } catch {
      if (crop === attempt) status.textContent = 'This browser could not open the image. Try a JPEG, PNG or WebP.';
    }
  }
  function enable(ready) {
    for (const el of dialog.querySelectorAll('button, input')) el.disabled = !ready;
    $('crop-cancel').disabled = saving;
    pointers.clear();
  }
  dialog.oncancel = event => { if (saving) event.preventDefault(); };
  $('crop-cancel').onclick = () => dialog.close();
  dialog.onclose = () => {
    image?.close?.();
    image = source = crop = active = null;
    pointers.clear();
  };

  // Positions are fractions of the frame, independent of CSS pixels and export
  // resolution. At 100% the shorter side fills the frame without stretching.
  const shortSide = () => Math.min(image.width, image.height);
  const fit = () => shortSide() / (active.key === 'wrapper'
    ? Math.max(image.width, image.height) : Math.hypot(image.width, image.height));
  function draw(target) {
    const ctx = target.getContext('2d'), size = target.width;
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    if (active.key !== 'wrapper') {
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2, 0, 2 * Math.PI);
      ctx.clip();
    }
    ctx.translate(size * (.5 + crop.x), size * (.5 + crop.y));
    ctx.rotate(crop.turns * Math.PI / 2);
    const scale = crop.zoom * size / shortSide();
    ctx.scale(scale, scale);
    if (target !== canvas) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, -image.width / 2, -image.height / 2, image.width, image.height);
    ctx.restore();
  }
  const clamp = (value, bound) => Math.max(-bound, Math.min(bound, value));
  function sizeLabel() {
    const automatic = Math.min(1024, Math.max(1, Math.round(shortSide() / crop.zoom)));
    pixels.placeholder = 'Auto';
    crop.pixels = pixels.valueAsNumber || null;
    const size = crop.pixels || automatic;
    $('crop-dimensions').textContent = pixels.validity.valid ? size + ' × ' + size + ' px' : '1–1024 px';
    $('crop-apply').disabled = !pixels.validity.valid;
    return size;
  }
  pixels.oninput = sizeLabel;
  function redraw() {
    sizeLabel();
    const long = crop.zoom * Math.max(image.width, image.height) / shortSide();
    const bounds = dimension => Math.abs(dimension - 1) / 2;
    crop.x = clamp(crop.x, bounds(crop.turns % 2 ? crop.zoom : long));
    crop.y = clamp(crop.y, bounds(crop.turns % 2 ? long : crop.zoom));
    slider.value = Math.log2(crop.zoom);
    $('zoom-value').textContent = Math.round(crop.zoom * 100) + '%';
    draw(canvas);
    if ($('overlay').checked && slots.front.thumb.naturalWidth) {
      const ctx = canvas.getContext('2d');
      ctx.save();
      ctx.globalAlpha = .4;
      ctx.drawImage(slots.front.thumb, 0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
  }
  $('overlay').onchange = redraw;
  $('copy-crop').onclick = () => {
    if (!slots.front.crop) return;
    crop = { ...slots.front.crop };
    crop.zoom = Math.max(fit() / 2, crop.zoom);
    pixels.value = crop.pixels || '';
    redraw();
  };
  function zoomTo(value, x = 0, y = 0) {
    const zoom = Math.max(fit() / 2, Math.min(8, value));
    crop.x = x + (crop.x - x) * zoom / crop.zoom;
    crop.y = y + (crop.y - y) * zoom / crop.zoom;
    crop.zoom = zoom;
  }
  slider.oninput = () => { zoomTo(2 ** Number(slider.value)); redraw(); };
  function center(zoom) {
    Object.assign(crop, { zoom, x: 0, y: 0 });
    redraw();
  }
  $('crop-fit').onclick = () => center(fit());
  $('crop-fill').onclick = () => center(1);
  $('crop-reset').onclick = () => { pixels.value = ''; crop.turns = 0; center(1); };
  $('crop-turn').onclick = () => {
    Object.assign(crop, { x: -crop.y, y: crop.x, turns: (crop.turns + 1) % 4 });
    redraw();
  };
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width - .5, y: (event.clientY - rect.top) / rect.height - .5 };
  }
  canvas.addEventListener('wheel', event => {
    if (!image || saving) return;
    event.preventDefault();
    const { x, y } = point(event);
    zoomTo(crop.zoom * Math.exp(-clamp(event.deltaY, 120) * .002), x, y);
    redraw();
  }, { passive: false });
  canvas.onpointerdown = event => {
    if (!image || saving || event.button !== 0 || pointers.size >= 2) return;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, point(event));
  };
  canvas.onlostpointercapture = event => pointers.delete(event.pointerId);
  canvas.onpointermove = event => {
    const old = pointers.get(event.pointerId);
    if (!old) return;
    const next = point(event);
    pointers.set(event.pointerId, next);
    const other = [...pointers.values()].find(p => p !== next);
    if (other) {
      const distance = p => Math.hypot(p.x - other.x, p.y - other.y);
      if (distance(old) > .001) zoomTo(crop.zoom * distance(next) / distance(old), other.x, other.y);
    } else {
      crop.x += next.x - old.x;
      crop.y += next.y - old.y;
    }
    redraw();
  };
  canvas.onkeydown = event => {
    const step = event.shiftKey ? .05 : .01;
    const move = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] }[event.key];
    if (!image || saving || !move) return;
    event.preventDefault();
    crop.x += move[0];
    crop.y += move[1];
    redraw();
  };

  $('crop-apply').onclick = async () => {
    if (!pixels.reportValidity()) return;
    const resolution = sizeLabel();
    saving = true;
    enable(false);
    status.textContent = 'Uploading crop…';
    try {
      const output = document.createElement('canvas'), hashes = [];
      const sizes = active.key === 'wrapper' ? [1024] : [1024, 256, 64];
      let thumb;
      for (const width of sizes) {
        const size = Math.min(width, resolution);
        if (hashes.length && size === output.width) { hashes.push(hashes.at(-1)); continue; }
        output.width = output.height = size;
        draw(output);
        const blob = await new Promise(done => output.toBlob(done, 'image/png'));
        if (!blob) throw Error('Could not prepare the crop.');
        hashes.push(await upload(blob));
        if (!thumb && (size <= 256 || active.key === 'wrapper')) thumb = output.toDataURL();
      }
      active.source = source;
      active.crop = crop;
      active.show(thumb, source.name || 'Saved crop');
      change(active.key, hashes.join('.'), thumb);
      dialog.close();
    } catch (error) {
      status.textContent = 'Upload failed. ' + error.message + ' Your crop is still here.';
    } finally {
      saving = false;
      enable(true);
      $('copy-crop').disabled = !slots.front.crop;
    }
  };
  function assign(key, state) {
    const slot = slots[key];
    slot.source = state?.source;
    slot.crop = state?.crop;
    slot.show(state?.src, state?.name);
  }
  return {
    copy(from, to) { assign(to, slots[from]); },
    snapshot() {
      return Object.fromEntries(faces.map(key => {
        const { source, crop, src, name } = slots[key];
        return [key, { source, crop, src, name }];
      }));
    },
    reset(state) { for (const key of faces) assign(key, state?.[key]); },
    async restore(key, reference) {
      const slot = slots[key];
      assign(key,null);
      if (!reference) return;
      const serial = slot.serial;
      const src = await ubuEditions.artwork(reference);
      if (slot.serial !== serial) return;
      slot.source = src;
      slot.show(src, src ? 'Saved crop' : 'Artwork unavailable');
    }
  };
}
