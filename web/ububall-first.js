'use strict';
/* What a visitor sees first (docs/rink-stage.md, decision 27): Home's panels around its ice, from the few scripts before this one, while the
   rest of the game is on its way. Pages that open on anything else wait for it (web/site.css). */
globalThis.ububallFirst = (() => {
  const root = document.documentElement, params = new URLSearchParams(location.search), at = history.state;
  // All deferred scripts have settled here, even when a request failed. Never time out a slow connection.
  document.addEventListener('DOMContentLoaded', () => {
    if (!root.classList.contains('booting')) return;
    window.ububallFirst?.done(false);
    root.classList.replace('booting', 'boot-failed');
    const dialog = document.getElementById('boot-error');
    dialog.dataset.blocking = 'true';
    dialog.oncancel = event => event.preventDefault();
    dialog.querySelector('button').onclick = () => location.reload();
    dialog.showModal();
  }, { once: true });
  const home = location.pathname === '/' && !root.classList.contains('discord-activity') && !(at?.setup || at?.tour || at?.match) && !['match', 'watch', 'roster', 'r', 'rules', 'bench'].some(name => params.has(name));
  document.querySelector(`.site-nav a[href="${location.pathname}"]`)?.setAttribute('aria-current', 'page');
  if (!home) return { done() {} };

  // Home shows the rink of the match that is waiting, or the one Quick play would use.
  const shown = key => { try { return ububallRules.rinkGeometry(ububallRules.resolve(JSON.parse(localStorage.getItem(key)).rules).settings); } catch { return null; } };
  const rink = shown('ububall-active-match') ?? shown('ububall-last-cpu-setup') ?? ububallRules.rinkGeometry(ububallRules.builtIn('standard').settings);
  ububallPanels.showRink(rink);
  ububallPanels.start();
  const ice = Object.assign(document.createElement('canvas'), { className: 'first-ice' }), logo = document.querySelector('.site-brand img');
  function paint() {
    const { width, height } = ice.getBoundingClientRect(), g = ice.getContext('2d');
    if (!width) return;
    ice.width = Math.round(width * devicePixelRatio); ice.height = Math.round(height * devicePixelRatio);
    ububallRink.setFrameTransform(g, ice.width, ice.height, rink.frame);
    ububallRink.drawRinkSurface(g, rink, ububallRink.themeColors(), logo);
  }
  const stage = document.querySelector('.rink-wrap');
  stage.style.setProperty('--centre-circle', 140 / rink.frame.w * 100 + '%');
  stage.prepend(ice);
  const sized = new ResizeObserver(paint);
  sized.observe(ice);
  logo.addEventListener('load', paint);

  // A key pressed before the game is here stays down, and is pressed again once it is.
  let pressed = null;
  function keep(event) {
    const key = event.target.closest('button');
    if (!key) return;
    event.preventDefault(); event.stopImmediatePropagation();
    pressed?.classList.remove('is-waiting');
    pressed = key; key.classList.add('is-waiting');
  }
  addEventListener('click', keep, true);
  root.classList.add('first');
  return {
    // The game has drawn its own ice, and its keys work.
    done(ready) {
      sized.disconnect(); logo.removeEventListener('load', paint); ice.remove();
      removeEventListener('click', keep, true);
      root.classList.remove('first');
      pressed?.classList.remove('is-waiting');
      if (ready) pressed?.click();
    }
  };
})();
