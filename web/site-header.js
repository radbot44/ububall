'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const apiFetch = (path, init) => (window.ubuPlatform?.fetch ? window.ubuPlatform.fetch(path, init) : fetch(path, init));

  let currentSession = null;
  let loginConfigured = false;
  let sessionSeq = 0;
  let loggingOut = false;
  let deletingAccount = false;
  let authPopup = null;
  let authTimer = null;
  let authPendingUntil = 0;
  const legalCache = new Map();
  let legalSeq = 0;
  const authChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ubu:auth') : null;

  async function completeAuthPopup(fromBroadcast = false) {
    authPendingUntil = 0;
    if (authTimer) {
      clearInterval(authTimer);
      authTimer = null;
    }
    if (authPopup && !authPopup.closed) {
      try { authPopup.close(); } catch {}
    }
    authPopup = null;
    await checkSession(!fromBroadcast);
  }

  if (authChannel) {
    authChannel.onmessage = async event => {
      if (event.data?.type === 'ubu-auth-complete') {
        await completeAuthPopup(true);
      } else if (event.data?.type === 'session-changed') {
        await checkSession(false);
      }
    };
  }

  window.addEventListener('storage', event => {
    if (event.key === 'ubu:auth-complete' && event.newValue) {
      void completeAuthPopup(true);
    }
  });

  function openDiscordLogin(event) {
    if (event && event.preventDefault) event.preventDefault();
    if (window.ubuActivity) {
      return window.ubuActivity.signIn().catch(error => {
        const status = $('online-status');
        if (status && $('online-dialog')?.open) status.textContent = error.message;
        else if (window.gameUi?.confirm) void window.gameUi.confirm({ title: 'Discord sign-in', message: error.message, confirmLabel: 'OK', cancelLabel: null });
      });
    }
    const returnPath = (location.pathname === '/index.html' ? '/' : location.pathname) + location.search + location.hash;
    if (window.ubuPlatform?.isNative) {
      authPendingUntil = Date.now() + 600000;
      void window.ubuPlatform.openDiscordLogin(returnPath).catch(() => {});
      return;
    }
    const redirect = () => {
      location.assign('/auth/discord?return=' + encodeURIComponent(returnPath));
    };
    if (document.fullscreenElement) {
      redirect();
      return;
    }
    if (authPopup && !authPopup.closed) {
      try { authPopup.focus(); return; } catch {}
    }
    const width = 520;
    const height = 750;
    const left = Math.max(0, Math.floor(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.floor(window.screenY + (window.outerHeight - height) / 2));
    const returnDest = '/auth-complete.html';
    const authUrl = '/auth/discord?return=' + encodeURIComponent(returnDest);

    authPopup = window.open(
      authUrl,
      'ubu_discord_auth',
      `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,status=no,resizable=yes`
    );

    if (!authPopup || typeof authPopup.closed === 'undefined') {
      redirect();
      return;
    }

    authPendingUntil = Date.now() + 600000;
    if (authTimer) clearInterval(authTimer);
    authTimer = setInterval(async () => {
      if (!authPopup || authPopup.closed) {
        clearInterval(authTimer);
        authTimer = null;
        await checkSession();
      }
    }, 600);
  }

  window.openDiscordLogin = openDiscordLogin;

  window.addEventListener('message', async event => {
    if (event.origin !== window.location.origin) return;
    if (authPopup && event.source && event.source !== authPopup) return;
    if (event.data?.type === 'ubu-auth-complete') {
      await completeAuthPopup(false);
    }
  });

  window.addEventListener('focus', () => {
    if (authPendingUntil > Date.now()) {
      void checkSession();
    }
  });

  // A check overtaken by a newer one answers with the newer one's result.
  let latestCheck = null;
  const checkSession = (broadcast = true) => latestCheck = readSession(broadcast);
  async function readSession(broadcast) {
    const seq = ++sessionSeq;
    try {
      const res = await apiFetch('/api/session', { signal: window.ubuActivity?.signal });
      if (seq !== sessionSeq) return latestCheck;
      if (res.status === 503) {
        const err = await res.json().catch(() => ({}));
        if (err?.error?.includes('not configured')) {
          loginConfigured = false;
          updateHeaderUI();
        }
        return currentSession;
      }
      if (res.status === 401 || res.status === 403) {
        window.ubuPlatform?.clearMobileToken?.();
        const prevOwner = currentSession?.owner || null;
        currentSession = null;
        updateHeaderUI();
        window.dispatchEvent(new CustomEvent('ubu:session', { detail: null }));
        if (broadcast && prevOwner) authChannel?.postMessage({ type: 'session-changed' });
        return null;
      }
      if (!res.ok) return currentSession;
      loginConfigured = true;
      const data = await res.json();
      if (seq !== sessionSeq) return latestCheck;
      if (data?.site) window.ubuPlatform?.setSiteOrigin?.(data.site);
      if (data?.token) window.ubuPlatform?.setMobileToken?.(data.token);
      const { token: _unusedToken, ...sessionPayload } = data || {};
      const prevOwner = currentSession?.owner || null;
      const prevName = currentSession?.name || null;
      currentSession = (sessionPayload?.owner || sessionPayload?.guest) ? sessionPayload : null;
      const nextOwner = currentSession?.owner || null;
      const nextName = currentSession?.name || null;
      if (nextOwner) authPendingUntil = 0;
      updateHeaderUI();
      window.dispatchEvent(new CustomEvent('ubu:session', { detail: currentSession }));
      if (broadcast && (prevOwner !== nextOwner || prevName !== nextName)) {
        authChannel?.postMessage({ type: 'session-changed' });
      }
      return currentSession;
    } catch {
      if (seq !== sessionSeq) return latestCheck;
      if (currentSession === null) updateHeaderUI();
      return currentSession;
    }
  }

  window.checkUbuSession = checkSession;
  window.getUbuSession = () => currentSession;

  function updateHeaderUI() {
    const loginBtn = $('login');
    const identityBtn = $('identity');
    const accountDialog = $('account-dialog');
    const discordIdentity = $('discord-identity');

    if (currentSession?.owner) {
      if (loginBtn) loginBtn.hidden = true;
      if (identityBtn) {
        identityBtn.hidden = false;
        identityBtn.disabled = false;
        identityBtn.title = `Signed in with Discord as ${currentSession.name || 'your Discord account'}`;
        const nameSpan = identityBtn.querySelector('.identity-name');
        if (nameSpan) nameSpan.textContent = currentSession.name || 'Account';
      }
      if (discordIdentity) {
        discordIdentity.textContent = currentSession.name ? `Connected as ${currentSession.name}` : 'Connected';
      }
    } else {
      if (loginBtn) {
        loginBtn.hidden = !loginConfigured;
        loginBtn.disabled = false;
      }
      if (identityBtn) {
        identityBtn.hidden = true;
      }
      if (accountDialog && accountDialog.open) {
        accountDialog.close();
      }
    }
  }

  function clearLocalMintCache() {
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith('ubumint:')) localStorage.removeItem(key);
      }
    } catch {}
  }

  async function logout() {
    if (!currentSession || loggingOut || deletingAccount) return;
    loggingOut = true;
    try {
      await apiFetch('/api/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Ubu-CSRF': currentSession.csrf || ''
        },
        body: JSON.stringify({})
      });
    } catch {}
    try {
      window.ubuPlatform?.clearMobileToken?.();
      const accountDialog = $('account-dialog');
      if (accountDialog && accountDialog.open) {
        accountDialog.close();
      }
      await checkSession(true);
    } finally {
      loggingOut = false;
    }
  }

  async function deleteAccount() {
    if (!currentSession?.owner || currentSession.guest || deletingAccount || loggingOut) return;
    if (!window.gameUi?.confirm) return;
    const confirmed = await window.gameUi.confirm({
      title: 'Delete account?',
      message: 'This unlinks your collection from Discord and deletes your saved teams and pack progress. All your Ububall sessions end. Serial numbers won’t be reused. Match rooms keep your player ID, display name, and fielded team until they expire. You can’t undo this.',
      confirmLabel: 'Delete account',
      danger: true
    });
    if (!confirmed || !currentSession?.owner) return;
    deletingAccount = true;
    const deleteBtn = $('account-delete');
    const originalText = deleteBtn ? deleteBtn.textContent : 'Delete account';
    if (deleteBtn) {
      deleteBtn.disabled = true;
      deleteBtn.textContent = 'Deleting…';
    }
    try {
      const res = await apiFetch('/api/account/delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Ubu-CSRF': currentSession.csrf || ''
        },
        body: JSON.stringify({})
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        await window.gameUi.confirm({
          title: 'Could not delete account',
          message: err?.error || 'Account deletion is temporarily unavailable. Please try again.',
          confirmLabel: 'OK',
          cancelLabel: null
        });
        return;
      }
      clearLocalMintCache();
      window.ubuPlatform?.clearMobileToken?.();
      const accountDialog = $('account-dialog');
      if (accountDialog && accountDialog.open) accountDialog.close();
      await checkSession(true);
      authChannel?.postMessage({ type: 'session-changed' });
    } catch {
      await window.gameUi.confirm({
        title: 'Could not delete account',
        message: 'Check your connection and try again.',
        confirmLabel: 'OK',
        cancelLabel: null
      });
    } finally {
      deletingAccount = false;
      if (deleteBtn) {
        deleteBtn.disabled = false;
        deleteBtn.textContent = originalText;
      }
    }
  }

  async function openLegalDoc(kind, hash = '') {
    if (kind !== 'terms' && kind !== 'privacy') return;
    const dialog = $('legal-dialog');
    const bodyEl = $('legal-dialog-body');
    const titleEl = $('legal-dialog-title');
    if (!dialog || !bodyEl || !titleEl) return;
    const moreMenu = $('more-menu');
    if (moreMenu?.matches?.(':popover-open')) {
      try { moreMenu.hidePopover(); } catch {}
    }
    titleEl.textContent = kind === 'terms' ? 'Terms of Service' : 'Privacy Policy';
    for (const tab of dialog.querySelectorAll('[data-legal-tab]')) {
      tab.setAttribute('aria-selected', String(tab.dataset.legalTab === kind));
    }
    if (!dialog.open) dialog.showModal();
    const seq = ++legalSeq;
    let html = legalCache.get(kind);
    if (!html) {
      bodyEl.textContent = 'Loading…';
      try {
        let res = await fetch(`/${kind}.html`);
        if (!res.ok) res = await fetch(`/${kind}`);
        if (res.ok) {
          const raw = await res.text();
          const parsed = new DOMParser().parseFromString(raw, 'text/html');
          html = parsed.getElementById('legal-content')?.innerHTML || '';
          if (html) legalCache.set(kind, html);
        }
      } catch {}
    }
    if (seq !== legalSeq) return;
    if (html) {
      bodyEl.innerHTML = html;
      const targetId = hash && hash.startsWith('#') ? decodeURIComponent(hash.slice(1)) : '';
      const anchor = targetId ? Array.from(bodyEl.querySelectorAll('[id]')).find(el => el.id === targetId) : null;
      if (anchor) anchor.scrollIntoView({ block: 'start' });
      else bodyEl.scrollTop = 0;
    } else {
      bodyEl.textContent = 'Could not load this document right now.';
    }
  }

  function wireMoreMenu() {
    const moreBtn = document.querySelector('.nav-more');
    const moreMenu = $('more-menu');
    if (!moreBtn || !moreMenu || moreMenu.dataset.wired) return;
    moreMenu.dataset.wired = '1';
    if (window.gameUi?.dropdown) {
      window.gameUi.dropdown(moreBtn, moreMenu, { align: 'end' });
      return;
    }
    moreBtn.setAttribute('aria-haspopup', 'true');
    moreBtn.setAttribute('aria-expanded', 'false');
    const placeFallback = () => {
      moreMenu.style.inset = 'auto';
      moreMenu.style.left = '0px';
      moreMenu.style.top = '0px';
      const a = moreBtn.getBoundingClientRect();
      const gap = 6, margin = 8;
      const w = Math.min(moreMenu.offsetWidth, innerWidth - margin * 2);
      const h = moreMenu.offsetHeight;
      const left = Math.max(margin, Math.min(a.right - w, innerWidth - margin - w));
      let top = a.bottom + gap;
      if (top + h > innerHeight - margin && a.top - gap - h >= margin) top = a.top - gap - h;
      moreMenu.style.left = left + 'px';
      moreMenu.style.top = Math.max(margin, Math.min(top, innerHeight - margin - h)) + 'px';
    };
    moreBtn.addEventListener('click', event => {
      event.preventDefault();
      if (moreMenu.matches(':popover-open')) {
        moreMenu.hidePopover();
        if (!moreMenu.matches(':popover-open')) moreBtn.setAttribute('aria-expanded', 'false');
        return;
      }
      moreMenu.showPopover();
      if (moreMenu.matches(':popover-open')) {
        moreBtn.setAttribute('aria-expanded', 'true');
        placeFallback();
      }
    });
    moreMenu.addEventListener('toggle', event => {
      const open = event.newState === 'open';
      moreBtn.setAttribute('aria-expanded', String(open));
      if (open) placeFallback();
    });
    window.addEventListener('resize', () => {
      if (moreMenu.matches(':popover-open')) placeFallback();
    });
  }

  function initHeader() {
    wireMoreMenu();
    const jump = $('tool-jump');
    if (jump) {
      const target = $(jump.getAttribute('aria-controls')), label = jump.textContent;
      let field, origin;
      const editor = jump.closest('main'), nav = document.querySelector('.site-nav');
      const bounds = control => (control.closest('.field') || control).getBoundingClientRect();
      const remember = event => {
        if (event.target.matches('input, select, textarea, summary')) field = event.target;
      };
      editor.addEventListener('focusin', remember);
      editor.addEventListener('input', remember);
      jump.onclick = () => {
        if (origin) {
          const { y, control, fraction } = origin;
          origin = null;
          jump.textContent = label;
          if (control?.getClientRects().length) {
            // Keep the label and control between the sticky toolbar and the portrait dock.
            const rect = bounds(control);
            const bottom = nav && getComputedStyle(nav).position === 'fixed' ? nav.getBoundingClientRect().top : innerHeight;
            const top = Math.max(jump.parentElement.offsetHeight + 8, Math.min(bottom - rect.height - 8, fraction * innerHeight));
            window.scrollBy(0, rect.top - top);
            control.focus({ preventScroll: true });
          } else window.scrollTo(0, y);
        } else {
          const rect = field?.getBoundingClientRect();
          const visible = rect && rect.bottom > jump.getBoundingClientRect().bottom && rect.top < innerHeight;
          origin = { y: window.scrollY, control: visible ? field : null, fraction: visible ? bounds(field).top / innerHeight : 0 };
          target.scrollIntoView({ block: 'start' });
          jump.textContent = 'Back to edit';
        }
      };
      // Scrolling back into the controls by hand ends the preview too.
      new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) {
          origin = null;
          jump.textContent = label;
        }
      }).observe(target);
    }
    const loginBtn = $('login');
    if (loginBtn) {
      loginBtn.addEventListener('click', openDiscordLogin);
    }

    for (const id of ['online-login', 'join-login']) {
      $(id)?.addEventListener('click', openDiscordLogin);
    }

    const identityBtn = $('identity');
    const accountDialog = $('account-dialog');
    const accountClose = $('account-close');
    const logoutBtn = $('logout');
    const deleteBtn = $('account-delete');
    const refreshBtn = $('account-refresh');
    const legalDialog = $('legal-dialog');
    const legalClose = $('legal-close');

    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        if (!currentSession?.owner || currentSession.guest) return;
        const requestOwner = currentSession.owner;
        refreshBtn.disabled = true;
        const originalText = refreshBtn.textContent;
        refreshBtn.textContent = 'Refreshing…';
        try {
          const res = await apiFetch('/api/session/refresh', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Ubu-CSRF': currentSession.csrf || ''
            },
            body: JSON.stringify({})
          });
          if (res.ok) {
            const data = await res.json();
            if (currentSession?.owner !== requestOwner) return;
            if (data?.token) window.ubuPlatform?.setMobileToken?.(data.token);
            const { token: _unusedToken, ...sessionFields } = data || {};
            currentSession = { ...currentSession, ...sessionFields };
            updateHeaderUI();
            window.dispatchEvent(new CustomEvent('ubu:session', { detail: currentSession }));
            authChannel?.postMessage({ type: 'session-changed' });
            refreshBtn.textContent = 'Refreshed';
            setTimeout(() => {
              refreshBtn.textContent = originalText;
              refreshBtn.disabled = false;
            }, 1200);
            return;
          }
        } catch {}
        refreshBtn.textContent = originalText;
        refreshBtn.disabled = false;
      });
    }

    if (identityBtn && accountDialog) {
      identityBtn.addEventListener('click', () => {
        if (!currentSession?.owner) return;
        if (!accountDialog.open) {
          accountDialog.showModal();
        }
      });
    }

    if (accountClose && accountDialog) {
      accountClose.addEventListener('click', () => {
        accountDialog.close();
      });
    }

    if (logoutBtn) {
      logoutBtn.addEventListener('click', logout);
    }

    if (deleteBtn) {
      deleteBtn.addEventListener('click', deleteAccount);
    }

    if (accountDialog) {
      accountDialog.addEventListener('click', event => {
        if (event.target === accountDialog) {
          accountDialog.close();
        }
      });
    }

    if (legalDialog) {
      legalClose?.addEventListener('click', () => legalDialog.close());
      legalDialog.addEventListener('click', event => {
        if (event.target === legalDialog) legalDialog.close();
      });
      for (const tab of legalDialog.querySelectorAll('[data-legal-tab]')) {
        tab.addEventListener('click', () => { void openLegalDoc(tab.dataset.legalTab); });
      }
    }

    document.addEventListener('click', event => {
      const trigger = event.target.closest?.('a[data-legal]');
      if (!trigger || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      let hash = '';
      try { hash = new URL(trigger.getAttribute('href') || '', location.origin).hash; } catch {}
      void openLegalDoc(trigger.dataset.legal, hash);
    });

    void checkSession();

    let lastVisible = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        const elapsed = Date.now() - lastVisible;
        lastVisible = Date.now();
        if (elapsed > 120000 || authPendingUntil > Date.now()) {
          void checkSession(false);
        }
      } else {
        lastVisible = Date.now();
      }
    });
    window.addEventListener('online', () => {
      void checkSession(false);
    });
  }

  document.addEventListener('DOMContentLoaded', initHeader, { once: true });
  if (document.readyState === 'complete') {
    initHeader();
  }
})();
