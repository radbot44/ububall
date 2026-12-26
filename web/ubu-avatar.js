'use strict';
// The collection viewer owns selection. The header, lobby and results all use the same portrait.
(() => {
  const $ = id => document.getElementById(id);
  // Shared by the game, Designer and Voice Demo. Only static markup goes here.
  $('identity').querySelector('.identity-name').insertAdjacentHTML('beforebegin', '<span id="identity-avatar" hidden></span>');
  $('account-dialog').querySelector('.account-identities').insertAdjacentHTML('afterbegin', `
      <div class="account-provider-row account-avatar-row">
        <span id="account-avatar" hidden></span>
        <div class="provider-info">
          <h3 id="account-avatar-title">Ububall avatar</h3>
          <p><span>Open an ubu in </span><a href="/collection" id="avatar-collection">Collection</a><span> to use it as your avatar.</span></p>
          <button id="avatar-remove" class="quiet" type="button" hidden>Remove avatar</button>
          <p id="avatar-error" role="status" hidden></p>
        </div>
      </div>`);
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('ubu:avatar') : null;
  let owner = null, profile = null, generation = 0, saving = false;

  function image(portrait, name = 'Avatar') {
    const model = ubuEditions.portraitModel(portrait, name);
    const art = ubuRender.spriteImg(model, 'ubu-avatar', 160);
    art.setAttribute('aria-hidden', 'true');
    return art;
  }
  function results(players) {
    for (const [side, id] of ['summary-left', 'summary-right'].entries()) {
      const group = $(id);
      group.replaceChildren();
      players?.avatars?.forEach((portrait, seat) => {
        if (!portrait || (players.sides?.[seat] ?? seat) !== side) return;
        const name = players.names[seat] || 'Player';
        const face = Object.assign(document.createElement('span'), { title: name });
        face.setAttribute('role', 'img');
        face.setAttribute('aria-label', name);
        face.append(image(portrait, name));
        group.append(face);
      });
      group.hidden = !group.childElementCount;
    }
  }
  function render(next, animate = false) {
    profile = next;
    for (const id of ['identity-avatar', 'account-avatar']) {
      const slot = $(id);
      slot.hidden = !profile;
      slot.replaceChildren(...(profile ? [image(profile.portrait, profile.name)] : []));
    }
    $('identity').querySelector('svg').toggleAttribute('hidden', Boolean(profile));
    $('account-avatar-title').textContent = profile ? profile.name : 'Ububall avatar';
    $('avatar-remove').hidden = !profile;
    $('avatar-error').hidden = true;
    if (animate && profile) {
      const face = $('identity-avatar').firstChild;
      const pop = () => {
        if (face.naturalWidth <= 1) return;
        face.removeEventListener('load', pop);
        face.classList.add('avatar-pop');
      };
      face.addEventListener('load', pop);
      pop();
    }
    window.dispatchEvent(new Event('ubu:avatar'));
  }

  async function request(options) {
    const response = await (window.ubuPlatform?.fetch ? window.ubuPlatform.fetch('/api/avatar', options) : fetch('/api/avatar', options));
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load your avatar.');
    return result.avatar;
  }
  async function refresh() {
    if (!owner || saving) return;
    const seq = ++generation;
    try {
      const next = await request();
      if (seq !== generation) return;
      $('avatar-error').hidden = true;
      if (JSON.stringify(next) !== JSON.stringify(profile)) render(next);
    } catch {
      if (seq === generation) {
        $('avatar-error').textContent = 'Could not load your avatar. Try Refresh.';
        $('avatar-error').hidden = false;
      }
    }
  }
  async function set(serial) {
    const session = window.getUbuSession();
    if (!owner || session?.owner !== owner || saving) return;
    const seq = ++generation;
    saving = true;
    $('avatar-remove').disabled = true;
    window.dispatchEvent(new Event('ubu:avatar'));
    try {
      const next = await request({ method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ubu-CSRF': session.csrf },
        body: JSON.stringify({ serial }) });
      if (seq !== generation) return;
      render(next, true);
      channel?.postMessage('changed');
    } catch (error) {
      if (seq === generation) throw error;
    } finally {
      if (seq === generation) {
        saving = false;
        $('avatar-remove').disabled = false;
        window.dispatchEvent(new Event('ubu:avatar'));
      }
    }
  }
  function sessionChanged(session) {
    const next = session?.owner || null;
    if (owner !== next) {
      ++generation;
      owner = next;
      saving = false;
      $('avatar-remove').disabled = false;
      render(null);
    }
    void refresh();
  }
  window.addEventListener('ubu:session', event => sessionChanged(event.detail));
  channel?.addEventListener('message', () => void refresh());
  $('avatar-collection').addEventListener('click', () => $('account-dialog').close());
  $('avatar-remove').onclick = async () => {
    try { await set(null); }
    catch (error) {
      $('avatar-error').textContent = error.message;
      $('avatar-error').hidden = false;
    }
  };
  window.ubuAvatar = {
    image, set, results, current: () => profile && image(profile.portrait, profile.name), get serial() { return profile?.serial; }, get saving() { return saving; },
    artworkChanged(serial) {
      if (profile?.serial === serial) { void refresh(); channel?.postMessage('changed'); }
    }
  };
  sessionChanged(window.getUbuSession());
})();
