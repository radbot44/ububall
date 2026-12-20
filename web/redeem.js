'use strict';
(async () => {
  const form = document.querySelector('form'), input = form.querySelector('input');
  const info = document.getElementById('info'), login = document.getElementById('login');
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
      info.textContent = 'Sign in to check this pack. You choose when to open it.';
      login.hidden = false;
      login.onclick = event => {
        try {
          sessionStorage.setItem(key, JSON.stringify({ code, until: Date.now() + 600000 }));
        } catch {
          event.preventDefault();
          info.textContent = 'Allow session storage to continue, or sign in at Ubu Mint and enter your code there.';
        }
      };
    }
    if (code) check();
    else {
      form.hidden = false;
      info.textContent = 'Enter your code to see the sealed pack.';
      form.onsubmit = event => {
        event.preventDefault();
        code = input.value.trim();
        if (code) check();
      };
    }
  } catch { info.textContent = 'Could not check sign-in. Open your link again to retry.'; }
})();
