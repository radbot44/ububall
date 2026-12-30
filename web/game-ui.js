'use strict';
// Game-styled UI shared by every screen: Ubu house-style icons, dropdowns anchored to the control that
// opens them (never pushing content), confirm and name dialogs, and a custom select. ububall
// runs inside Discord Activities and as a phone app, so nothing here falls back to browser UI.
(function(root) {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function icon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('fill-rule', 'evenodd');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('icon');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#icon-' + name);
    svg.append(use);
    return svg;
  }
  // Markup asks for an icon with <i data-icon="name"></i> or pre-rendered <svg class="icon"><use href="#icon-name"></use></svg>.
  function fillIcons(scope = document) {
    for (const holder of scope.querySelectorAll('i[data-icon]')) holder.replaceWith(icon(holder.dataset.icon));
  }

  const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };

  let uiScale = 1;
  function updateScale() {
    uiScale = (typeof document !== 'undefined' && parseFloat(getComputedStyle(document.documentElement).fontSize) / 16) || 1;
    return uiScale;
  }
  updateScale();
  if (typeof addEventListener === 'function') addEventListener('resize', updateScale);
  if (typeof matchMedia === 'function') {
    try { matchMedia('(orientation: portrait)').addEventListener('change', updateScale); } catch {}
  }

  // A popover placed under its anchor (or above, when there is no room below), kept on screen.
  // `align: 'end'` lines its right edge up with the anchor's.
  function place(popover, anchor, align = 'start') {
    const a = anchor.getBoundingClientRect(), gap = 6 * uiScale, margin = 8 * uiScale;
    popover.style.inset = 'auto';
    popover.style.left = popover.style.top = '0px';
    if (popover.classList.contains('game-select-list')) popover.style.minWidth = a.width + 'px';
    const width = Math.min(popover.offsetWidth, innerWidth - margin * 2), height = popover.offsetHeight;
    let left = align === 'end' ? a.right - width : a.left;
    left = Math.max(margin, Math.min(left, innerWidth - margin - width));
    let top = a.bottom + gap;
    if (top + height > innerHeight - margin && a.top - gap - height >= margin) top = a.top - gap - height;
    popover.style.left = left + 'px';
    popover.style.top = Math.max(margin, Math.min(top, innerHeight - margin - height)) + 'px';
  }
  // Wires a button to a popover: the button toggles it (light dismiss closes it), and it opens
  // anchored to whichever button opened it last. `prepare` runs before it shows.
  function dropdown(button, popover, { align = 'start', prepare, haspopup = 'true' } = {}) {
    popover.classList.add('game-popover');
    if (!popover.hasAttribute('popover')) popover.popover = 'auto';
    button.popoverTargetElement = popover; button.popoverTargetAction = 'toggle';
    button.setAttribute('aria-haspopup', haspopup);
    button.addEventListener('click', event => {
      event.preventDefault();
      const wasOpen = popover.matches(':popover-open');
      if (wasOpen && popover.anchor === button) {
        popover.hidePopover();
        if (!popover.matches(':popover-open')) button.setAttribute('aria-expanded', 'false');
        return;
      }
      // One of its own rows only changes what it shows, and it still hangs from what opened it.
      const deeper = popover.contains(button);
      if (!deeper) {
        if (wasOpen) popover.anchor?.setAttribute('aria-expanded', 'false');
        popover.anchor = button;
        popover._align = align;
      }
      prepare?.(event);
      if (!wasOpen) popover.showPopover();
      if (popover.matches(':popover-open')) {
        popover.anchor.setAttribute('aria-expanded', 'true');
        place(popover, popover.anchor, popover._align);
        if (deeper) popover.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
      }
    });
    if (!popover.dataset.placed) {
      popover.dataset.placed = '1';
      popover.addEventListener('toggle', event => {
        const open = event.newState === 'open';
        if (popover.anchor) popover.anchor.setAttribute('aria-expanded', String(open));
        if (open && popover.anchor) place(popover, popover.anchor, popover._align);
      });
      addEventListener('resize', () => { if (popover.matches(':popover-open') && popover.anchor) place(popover, popover.anchor, popover._align); });
      addEventListener('scroll', event => {
        if (!popover.matches(':popover-open') || !popover.anchor) return;
        if (event.target === popover || popover.contains?.(event.target)) return;
        const a = popover.anchor.getBoundingClientRect();
        if (a.bottom < 0 || a.top > innerHeight || a.right < 0 || a.left > innerWidth) popover.hidePopover();
        else place(popover, popover.anchor, popover._align);
      }, true);
    }
    button.setAttribute('aria-expanded', 'false');
  }

  // Never leak raw JS runtime error jargon into player-facing modals.
  const RAW_RUNTIME_ERROR = /^(Cannot (read|set) propert|.* is not (a function|defined|iterable|an object|a constructor)|undefined is not|null is not|Right-hand side of|Assignment to constant|Unexpected token|Failed to execute ['"])/i;
  function errorMessage(error, fallback = 'Something went wrong. Please try again.') {
    const raw = typeof error === 'string' ? error : error?.message;
    if (!raw || typeof raw !== 'string') return fallback;
    const text = raw.trim();
    if (!text || RAW_RUNTIME_ERROR.test(text)) return fallback;
    return text;
  }

  // Confirm and name dialogs, styled as game panels. Each creates an isolated top-layer dialog
  // removed on close so concurrent alerts or confirmations never collide.
  function panel({ title, message, preview, input, confirmLabel = 'OK', cancelLabel = 'Cancel', danger = false, signal }) {
    if (signal?.aborted) return Promise.resolve(input ? null : false);
    const safeMsg = message ? errorMessage(message) : '';
    const dlg = document.body.appendChild(el('dialog', { className: 'game-dialog' }));
    const field = input ? el('input', { className: 'game-dialog-input', value: input.value || '', maxLength: input.maxLength || 40, required: true }) : null;
    if (field) {
      field.setAttribute('aria-label', input.label || title);
      field.readOnly = Boolean(input.readOnly);
    }
    const showCancel = cancelLabel !== null && cancelLabel !== false && cancelLabel !== '';
    const confirmBtn = el('button', { type: 'submit', className: danger ? 'game-dialog-danger' : 'primary', textContent: confirmLabel ?? '' });
    confirmBtn.hidden = confirmLabel === null; // The preview submits the form itself.
    const cancelBtn = showCancel ? el('button', { type: 'button', className: 'quiet', textContent: cancelLabel }) : null;
    const actions = el('div', { className: 'game-dialog-actions' }, ...(cancelBtn ? [cancelBtn] : []), confirmBtn);
    // `input.random` (a function giving a new value) adds a button that fills the field with one.
    const shuffle = field && input.random ? el('button', { type: 'button', className: 'game-dialog-random', title: 'Random' }, icon('arrows-shuffle')) : null;
    if (shuffle) {
      shuffle.setAttribute('aria-label', 'Random');
      shuffle.onclick = () => { field.value = input.random(); field.focus(); field.select(); };
    }
    const fieldRow = shuffle ? el('div', { className: 'game-dialog-field' }, field, shuffle) : field;
    const form = el('form', { method: 'dialog' }, el('h2', { textContent: title }), ...(preview ? [preview] : []), ...(safeMsg ? [el('p', { textContent: safeMsg })] : []),
      ...(fieldRow ? [fieldRow] : []), actions);
    dlg.replaceChildren(form);
    dlg.setAttribute('aria-label', title);
    return new Promise(resolve => {
      let answer = null;
      if (cancelBtn) cancelBtn.onclick = () => dlg.close();
      form.onsubmit = event => {
        event.preventDefault();
        if (field && !field.value.trim()) { field.focus(); return; }
        answer = field ? field.value : true; dlg.close();
      };
      const cancel = () => dlg.close();
      signal?.addEventListener('abort', cancel, { once: true });
      dlg.addEventListener('close', () => {
        signal?.removeEventListener('abort', cancel);
        dlg.remove();
        resolve(answer ?? (field ? null : false));
      }, { once: true });
      dlg.showModal();
      // A second Enter from the button that opened a destructive prompt must be safe.
      (field || (danger && cancelBtn) || confirmBtn).focus();
      field?.select();
    });
  }
  const confirm = options => panel(options);
  const ask = options => panel({ confirmLabel: 'Save', ...options, input: options.input || {} });

  // Blocking modal notice that cannot be dismissed via Escape or backdrop until confirmed.
  function blocking({ title, message, confirmLabel = 'Refresh', onConfirm = () => location.reload() }) {
    const existing = document.querySelector('.game-dialog[data-blocking="true"]');
    if (existing) { if (!existing.open) existing.showModal(); return existing; }
    const dlg = document.body.appendChild(el('dialog', { className: 'game-dialog' }));
    dlg.dataset.blocking = 'true';
    const confirmBtn = el('button', { type: 'button', className: 'primary', textContent: confirmLabel });
    const actions = el('div', { className: 'game-dialog-actions' }, confirmBtn);
    dlg.replaceChildren(el('div', {}, el('h2', { textContent: title }), ...(message ? [el('p', { textContent: message })] : []), actions));
    dlg.setAttribute('aria-label', title);
    dlg.addEventListener('cancel', event => event.preventDefault());
    confirmBtn.onclick = () => onConfirm();
    dlg.showModal();
    confirmBtn.focus();
    return dlg;
  }

  // Replaces a <select>'s browser popup with a game dropdown. The select stays the source of
  // truth (value, options, change events); call sync() after changing it in code.
  function select(native) {
    const label = el('span', { className: 'game-select-label' });
    const button = el('button', { type: 'button', className: 'game-select ' + native.className }, label, icon('chevron-down'));
    button.setAttribute('aria-label', native.getAttribute('aria-label') || '');
    if (native.id) button.dataset.for = native.id;
    const list = el('div', { className: 'game-select-list' });
    list.setAttribute('role', 'listbox');
    native.hidden = true; native.tabIndex = -1;
    native.after(button, list);
    function option(o) {
      const item = el('button', { type: 'button', className: 'game-select-option', textContent: o.textContent, disabled: o.disabled });
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(o.value === native.value));
      item.onclick = () => {
        list.hidePopover();
        button.focus();
        if (native.value === o.value) return;
        native.value = o.value; sync(); native.dispatchEvent(new Event('change', { bubbles: true }));
      };
      return item;
    }
    function fill() {
      list.replaceChildren(...[...native.children].map(child => child.tagName === 'OPTGROUP'
        ? el('div', { className: 'game-select-group' }, el('span', { textContent: child.label }), ...[...child.children].map(option))
        : option(child)));
    }
    function sync() {
      label.textContent = native.selectedOptions[0]?.textContent || '';
      button.disabled = native.disabled;
      if (native.disabled && list.matches(':popover-open')) list.hidePopover();
      else if (list.matches(':popover-open')) { fill(); place(list, button, list._align); }
    }
    dropdown(button, list, { prepare: fill, haspopup: 'listbox' });
    list.addEventListener('toggle', event => { if (event.newState === 'open') (list.querySelector('[aria-selected="true"]') || list.querySelector('button'))?.focus(); });
    // Arrow/Home/End keys move through the options; Escape closes and restores trigger focus.
    list.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        list.hidePopover();
        button.focus();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const items = [...list.querySelectorAll('button:not(:disabled)')];
      if (!items.length) return;
      if (event.key === 'Home') { items[0].focus(); return; }
      if (event.key === 'End') { items[items.length - 1].focus(); return; }
      const at = items.indexOf(document.activeElement);
      items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    });
    native.addEventListener('change', sync);
    new MutationObserver(sync).observe(native, { childList: true, subtree: true, attributes: true });
    sync();
    return { button, sync };
  }

  // Tooltips: any element with data-tip names itself on hover, keyboard focus or a long press on
  // touch, above the element (below when there is no room). A long press swallows the tap that
  // ends it, so naming a super on a tile never picks the tile. data-hold-tip shows on a long press only.
  let tip = null, tipFor = null, pressTimer = 0, hideTimer = 0, swallowTimer = 0, pressed = null, swallow = false;
  const tipText = target => target?.dataset.tip || target?.dataset.holdTip;
  function showTip(target) {
    if (!tipText(target)) return;
    tip ||= document.body.appendChild(el('div', { className: 'game-tip', popover: 'manual', role: 'tooltip' }));
    clearTimeout(hideTimer);
    tip.textContent = tipText(target); tipFor = target;
    if (tip.matches(':popover-open')) tip.hidePopover();
    tip.showPopover();
    tip.style.left = tip.style.top = '0';
    const a = target.getBoundingClientRect(), gap = 6 * uiScale, margin = 8 * uiScale, width = tip.offsetWidth, height = tip.offsetHeight;
    const top = a.top - gap - height >= margin ? a.top - gap - height : a.bottom + gap;
    tip.style.left = Math.max(margin, Math.min(a.left + a.width / 2 - width / 2, innerWidth - margin - width)) + 'px';
    tip.style.top = Math.max(margin, Math.min(top, innerHeight - margin - height)) + 'px';
  }
  function hideTip(delay = 0) {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (tip?.matches(':popover-open')) tip.hidePopover(); tipFor = null; }, delay);
  }
  function helpTooltip(button, description) {
    button.dataset.tip = description;
    button.setAttribute('aria-description', description);
    button.addEventListener('click', () => showTip(button));
    button.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || tipFor !== button) return;
      event.preventDefault();
      event.stopPropagation();
      hideTip();
    });
  }
  const tipTarget = event => event.target.closest?.('[data-tip]');
  addEventListener('pointerover', event => { const t = tipTarget(event); if (event.pointerType === 'mouse' && t && t !== tipFor) showTip(t); });
  addEventListener('pointerout', event => { const t = tipTarget(event); if (event.pointerType === 'mouse' && t && !t.contains(event.relatedTarget)) hideTip(); });
  addEventListener('focusin', event => {
    const target = tipTarget(event);
    // Dismissing a dropdown can return focus during the browser's popover operation.
    if (target) requestAnimationFrame(() => { if (target.matches(':focus-visible') && target !== tipFor) showTip(target); });
  });
  addEventListener('focusout', event => { if (tipTarget(event) === tipFor) hideTip(); });
  addEventListener('pointerdown', event => {
    swallow = false; clearTimeout(pressTimer); clearTimeout(swallowTimer);
    const t = event.target.closest?.('[data-tip], [data-hold-tip]');
    if (tipFor && tipFor !== t) hideTip();
    if (event.pointerType === 'mouse' || !tipText(t)) return;
    pressed = { x: event.clientX, y: event.clientY };
    pressTimer = setTimeout(() => { swallow = true; showTip(t); }, 450);
  });
  addEventListener('pointermove', event => {
    if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 10 * uiScale) { clearTimeout(pressTimer); pressed = null; }
  });
  addEventListener('pointerup', event => {
    clearTimeout(pressTimer); pressed = null;
    if (swallow && event.pointerType !== 'mouse') {
      // Longer notes stay up long enough to read.
      hideTip(Math.max(1500, tipText(tipFor)?.length * 45 || 0));
      clearTimeout(swallowTimer);
      swallowTimer = setTimeout(() => { swallow = false; }, 0);
    }
  });
  addEventListener('pointercancel', () => {
    clearTimeout(pressTimer); clearTimeout(swallowTimer);
    pressed = null; swallow = false;
    if (tipFor) hideTip();
  });
  addEventListener('click', event => {
    if (swallow) {
      clearTimeout(swallowTimer);
      swallow = false;
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  addEventListener('contextmenu', event => { if (swallow || tipTarget(event)) event.preventDefault(); }, true);
  for (const type of ['scroll', 'resize']) addEventListener(type, () => { if (tipFor) hideTip(); }, true);

  // Whether the player gets around by keyboard: then focus moves on to what has just opened. With a mouse or a finger it
  // stays where it is, and no key lights up.
  let keyed = false;
  addEventListener('keydown', event => { if (event.key === 'Tab' || document.activeElement?.matches(':focus-visible')) keyed = true; }, true);
  addEventListener('pointerdown', () => { keyed = false; }, true);

  // Escape, and Back on Android, goes one step back from a page that isn't a dialog. A dialog or menu in front of it closes first.
  function onEscape(here, back) {
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || !here() || document.querySelector('dialog:modal, :popover-open')) return;
      event.preventDefault(); void back();
    });
  }

  root.gameUi = { ICONS: {}, byKeys: () => keyed, onEscape, icon, fillIcons, dropdown, place, confirm, ask, blocking, select, errorMessage, helpTooltip, scale: () => uiScale, updateScale };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => fillIcons());
  else fillIcons();
})(globalThis);
