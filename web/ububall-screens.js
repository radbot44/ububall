'use strict';
/* Full-screen pages (docs/rink-stage.md, decision 26): Pause, passing the screen, Settings and the rest that aren't cut
   around the rink. Each has a layout of its own, in its stylesheet, made of the boards' lettering, keys and dots. This
   paints a page's keys and prints and fits its words, when it opens and whenever it changes. */
globalThis.ububallScreens = (() => {
  const { furnish, sharpness, dotsOn, inkOf } = ububallPanels, { halftone } = ububallMould;
  const unit = el => parseFloat(getComputedStyle(el).getPropertyValue('--u')) || 1;

  // A `.screen-print` canvas is a sheet printed in one colour, its --piece, with the game's dots. A page that prints its own
  // gives the canvas a `print`, and a `look` that says what it depends on.
  function print(canvas, u) {
    const w = canvas.offsetWidth, h = canvas.offsetHeight, scale = sharpness(), color = inkOf(getComputedStyle(canvas), '--piece');
    const key = [w, h, u.toFixed(3), scale, color, canvas.look?.()].join();
    if (!w || !h || canvas.dataset.cut === key) return;
    canvas.dataset.cut = key;
    canvas.width = Math.ceil(w * scale); canvas.height = Math.ceil(h * scale);
    const g = canvas.getContext('2d');
    g.scale(scale, scale); g.fillStyle = color; g.fillRect(0, 0, w, h);
    if (canvas.print) canvas.print(g, w, h, u); else halftone(g, w, h, Math.max(u, .6), dotsOn(color));
  }
  function dress(screen) {
    if (!screen.getClientRects().length) return;
    const u = unit(screen);
    // Keys in a `.climb` row follow the slope of the bar they stand on.
    for (const row of screen.querySelectorAll('.climb')) {
      const slope = parseFloat(getComputedStyle(row).getPropertyValue('--slope')) || 0, at = [...row.children].map(key => key.offsetLeft + key.offsetWidth / 2);
      [...row.children].forEach((key, i) => key.style.setProperty('--climb', slope * at[i] + 'px'));
    }
    for (const canvas of screen.querySelectorAll('.screen-print')) print(canvas, u);
    furnish(screen, u);
  }
  const sized = new ResizeObserver(entries => { for (const { target } of entries) dress(target); });
  // The replay choices resize with the viewport in a dialog outside the full screens.
  const choices = document.getElementById('take-choices');
  if (choices) sized.observe(choices);
  const stale = new Set(), ours = n => n.matches?.('.cut-face, .cut-ring');
  const changed = new MutationObserver(records => {
    for (const r of records) if (r.type !== 'childList' || [...r.addedNodes, ...r.removedNodes].some(n => !ours(n))) {
      if (!stale.size) requestAnimationFrame(() => { for (const screen of stale) dress(screen); stale.clear(); });
      stale.add((r.target.closest ? r.target : r.target.parentElement)?.closest('.screen'));
    }
    stale.delete(undefined); stale.delete(null);
  });
  for (const screen of document.querySelectorAll('.screen')) {
    sized.observe(screen);
    changed.observe(screen, { childList: true, characterData: true, subtree: true, attributeFilter: ['hidden', 'disabled', 'class', 'data-team', 'data-page', 'aria-pressed', 'aria-expanded'] });
  }
  document.fonts?.ready.then(() => { for (const screen of document.querySelectorAll('.screen')) dress(screen); });

  // Up and down walk a list of big words.
  document.addEventListener('keydown', event => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key], word = event.target.closest?.('.word');
    if (!step || !word) return;
    const words = [...word.closest('.screen').querySelectorAll('.word')].filter(el => el.getClientRects().length && !el.disabled);
    event.preventDefault();
    words[(words.indexOf(word) + step + words.length) % words.length].focus();
  });

  return { dress, unit };
})();
