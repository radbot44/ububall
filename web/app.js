'use strict';
// The main screens share one page and persistent rink stage, switching by path.
(() => {
  if (!window.ububallReady) return; // Leave the boot screen in charge of recovery.
  const screens = { '/': 'play', '/arcade': 'arcade', '/mint': 'mint', '/collection': 'collection' };
  const titles = { play: 'Ububall', arcade: 'Arcade · Ububall', mint: 'Ubu Mint · Ububall', collection: 'Collection · Ububall' };
  const screenOf = path => Object.hasOwn(screens, path) ? screens[path] : null;
  const appParams = new Set(['match', 'watch', 'roster', 'room']);
  const activityParams = window.ubuActivity
    ? [...new URL(location.href).searchParams].filter(([k]) => !appParams.has(k))
    : [];
  const withActivitySearch = href => {
    const url = new URL(href, location.origin);
    for (const [k, v] of activityParams) {
      if (!url.searchParams.has(k)) url.searchParams.set(k, v);
    }
    return url;
  };
  const loadedScripts = new Map();
  let guard = null;
  let screenTransition = (_, apply) => apply();
  let activeScreen = null;
  let playUrl = (screenOf(location.pathname) || 'play') === 'play' ? location.href : withActivitySearch('/').href;
  let navToken = 0;

  // Ubu Mint and Collection share site.js; load it on the first visit to either screen, or when
  // the team picker opens the ubu viewer. Failed scripts evict themselves so later visits can retry.
  function loadScript(src) {
    if (!loadedScripts.has(src)) {
      const promise = new Promise((resolve, reject) => {
        const script = Object.assign(document.createElement('script'), { src, async: false });
        script.onload = resolve;
        script.onerror = () => {
          script.remove();
          loadedScripts.delete(src);
          reject(new Error(`Could not load ${src}.`));
        };
        document.head.append(script);
      });
      loadedScripts.set(src, promise);
    }
    return loadedScripts.get(src);
  }
  async function loadMintScripts() {
    // A failed dependency must not leave a half-initialized site.js cached across retries.
    await Promise.all(['pack-design.js', 'pack-print.js', 'pack-toys.js', 'pack-scene.js', 'ubu-card.js'].map(loadScript));
    return loadScript('site.js');
  }
  async function loadArcade() {
    if (window.ubuArcade) return;
    // Keep the current rink on screen until the table has its final layout.
    const style = new Promise((resolve, reject) => {
      let link = document.getElementById('arcade-style');
      if (link?.sheet) return resolve();
      if (!link) {
        link = Object.assign(document.createElement('link'), { id: 'arcade-style', rel: 'stylesheet', href: '/arcade.css' });
        document.head.append(link);
      }
      link.addEventListener('load', resolve, { once: true });
      link.addEventListener('error', () => { link.remove(); reject(); }, { once: true });
    });
    try {
      await Promise.all([style, ...['arcade-go.js', 'arcade-checkers.js', 'arcade-chess.js', 'arcade-room.js', 'chess-pieces.js', 'go-territory.js', 'go-board.js', 'arcade-panels.js', 'arcade-online.js'].map(loadScript)]);
      await loadScript('arcade.js');
    } catch {
      document.getElementById('arcade').textContent = 'Could not load Arcade. Check your connection and try again.';
    }
  }
  window.loadMintScripts = loadMintScripts;
  window.loadPackWrappers = () => loadScript('pack-wrappers.js');
  window.loadMp4Script = () => loadScript('mp4.js');
  window.loadQrScript = () => loadScript('qr-code.js');
  window.loadGoCPU = () => loadScript('arcade-cpu.js');
  window.loadCheckersCPU = () => loadScript('checkers-cpu.js');
  window.loadChessCPU = () => loadScript('chess-cpu.js');
  window.setUbuScreenGuard = fn => { guard = typeof fn === 'function' ? fn : null; };
  window.setUbuScreenTransition = fn => { screenTransition = typeof fn === 'function' ? fn : (_, apply) => apply(); };

  const rememberPlayUrl = () => {
    if ((screenOf(location.pathname) || 'play') === 'play') playUrl = location.href;
  };
  addEventListener('pointerdown', rememberPlayUrl, true);
  addEventListener('keydown', rememberPlayUrl, true);

  function closeTransientUI() {
    for (const dlg of document.querySelectorAll('dialog[open]:not([data-blocking="true"])')) {
      dlg.close();
    }
    for (const pop of document.querySelectorAll('.game-popover, #more-menu, .stat-drawer')) {
      if (pop.matches?.(':popover-open')) {
        try { pop.hidePopover(); } catch {}
      }
    }
  }

  function show() {
    const screen = screenOf(location.pathname) || 'play';
    const prev = activeScreen;
    activeScreen = screen;
    if (screen === 'play') playUrl = location.href;
    if (prev && prev !== screen) closeTransientUI();
    screenTransition(screen, () => {
      for (const el of document.querySelectorAll('[data-screen]')) el.hidden = el.dataset.screen !== screen;
      if (screen === 'arcade') window.ubuArcade?.open();
      if (prev && prev !== screen) {
        scrollTo(0, 0);
        document.body?.scrollTo?.(0, 0);
      }
    }, prev);
    for (const link of document.querySelectorAll('.site-nav a')) {
      if (screenOf(new URL(link.href).pathname) === screen) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    document.title = titles[screen];
    if (screen === 'arcade' && !prev) {
      void loadArcade().then(() => { if (activeScreen === 'arcade') window.ubuArcade?.open(); });
    } else if (screen === 'mint' || screen === 'collection') {
      loadMintScripts().catch(() => {
        const statusEl = document.getElementById(screen === 'mint' ? 'status' : 'collection-status');
        if (statusEl) {
          statusEl.textContent = 'Could not load this screen. Check your connection and try again.';
          statusEl.hidden = false;
        }
      });
    }
    window.dispatchEvent(new CustomEvent('ubu:screen', { detail: screen }));
  }

  async function navigateUbuScreen(href) {
    const raw = new URL(href, location.origin);
    const next = raw.origin === location.origin ? screenOf(raw.pathname) : null;
    if (!next) return false;
    const url = activityParams.length ? withActivitySearch(raw.href) : raw;
    document.getElementById('more-menu')?.hidePopover();
    const current = activeScreen || screenOf(location.pathname) || 'play';
    const token = ++navToken;
    if (next === 'arcade' && current !== next) {
      await loadArcade();
      if (token !== navToken) return false;
    }
    if (current === 'arcade' && window.ubuArcade) {
      if (next === 'arcade' && !url.searchParams.has('room')) return true;
      if (!await window.ubuArcade.canLeave(url) || token !== navToken) return false;
    }
    if (current === 'play' && next !== 'play' && guard) {
      rememberPlayUrl();
      if (await guard(next) === false || token !== navToken) return false;
    }
    if (url.href !== location.href) history.pushState(null, '', url);
    show();
    return true;
  }

  document.addEventListener('click', event => {
    const link = event.target.closest('a[href]');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute('download')) return;
    const url = new URL(link.href);
    if (url.origin !== location.origin || !screenOf(url.pathname)) return;
    event.preventDefault();
    void navigateUbuScreen(url.href);
  });

  window.addEventListener('popstate', async () => {
    const next = screenOf(location.pathname) || 'play';
    const current = activeScreen || 'play';
    const token = ++navToken;
    if (next === 'arcade' && current !== next) {
      await loadArcade();
      if (token !== navToken) return;
    }
    if (current === 'arcade' && window.ubuArcade) {
      const saved = window.ubuArcade.url();
      if (!await window.ubuArcade.canLeave(new URL(location.href))) {
        history.pushState(null, '', saved);
        return;
      }
      if (next === current) { window.ubuArcade.open(); return; }
    }
    if (next === current) {
      if (next === 'play') playUrl = location.href;
      return;
    }
    const savedPlayUrl = playUrl;
    if (current === 'play' && next !== 'play' && guard) {
      if (await guard(next) === false) {
        if (token === navToken && location.href !== savedPlayUrl) {
          history.pushState(null, '', savedPlayUrl);
        }
        return;
      }
      if (token !== navToken) return;
    }
    show();
  });

  window.navigateUbuScreen = navigateUbuScreen;
  window.showUbuScreen = show;
  show();
  document.documentElement.classList.remove('booting');
  window.ububallFirst?.done(true);
  // The CPU thinks in its own worker. The page's copy only stands in for one that fails, so it comes after everything else.
  addEventListener('load', () => { loadScript('ububall-cpu.js').catch(() => {}); });
  window.ubuPlatform?.markAppReady?.();
})();
