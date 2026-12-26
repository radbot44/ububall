'use strict';
(async () => {
  const form = document.querySelector('form'), input = form.querySelector('input');
  const info = document.getElementById('info'), login = document.getElementById('login');
  const claim = document.getElementById('claim'), preview = document.getElementById('preview');
  const key = 'ubu:redeem-return';
  const url = new URL(location.href);
  let code = decodeURIComponent(url.pathname.slice(8)) || url.searchParams.get('code');
  try {
    if (!code) {
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (saved && Date.now() < saved.until) code = saved.code;
    }
    sessionStorage.removeItem(key);
  } catch {}
  history.replaceState(null, '', '/redeem');
  const proceed = () => location.replace('/mint#redeem=' + encodeURIComponent(code));
  try {
    const user = await (await fetch('/api/session')).json();
    function check() {
      if (user.owner) { proceed(); return; }
      form.hidden = true;
      info.textContent = preview && !preview.hidden ? 'Sign in to claim this pack.' : 'Sign in to check your code.';
      claim.hidden = false;
    }
    function edit() {
      claim.hidden = true;
      form.hidden = false;
      info.textContent = 'Enter your pack code.';
      // Only the code in the original link belongs to the public preview.
      if (preview) preview.hidden = true;
      document.title = 'Redeem a pack · Ububall';
      document.querySelector('h1').textContent = 'Redeem a pack';
    }
    document.getElementById('edit-code').onclick = () => {
      try { sessionStorage.removeItem(key); } catch {}
      edit();
      input.value = code;
      input.select();
    };
    form.onsubmit = event => {
      event.preventDefault();
      code = input.value.trim();
      if (code) { check(); if (!user.owner) login.focus(); }
    };
    login.onclick = event => {
      try {
        sessionStorage.setItem(key, JSON.stringify({ code, until: Date.now() + 600000 }));
      } catch {
        event.preventDefault();
        info.textContent = 'Allow session storage to continue, or sign in at Ubu Mint and enter your code there.';
      }
    };
    if (code) check();
    else edit();
  } catch { info.textContent = 'Could not check sign-in. Open your link again to retry.'; }
})();
