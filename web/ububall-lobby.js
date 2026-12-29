'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const tag = (type, text, className = '') => Object.assign(document.createElement(type), { textContent: text, className });
  const seatNumber = (view, i) => view.seatNumbers?.[i] ?? i + 1;
  const label = (view, i) => view.names[i] || 'Guest ' + seatNumber(view, i);
  function portrait(view, i) {
    const name = label(view, i);
    return view.avatars?.[i] ? window.ubuAvatar.image(view.avatars[i], name)
      : tag('span', view.names[i] && name !== 'Guest ' + seatNumber(view, i) ? name.slice(0, 2).toUpperCase() : 'G' + seatNumber(view, i), 'seat-icon');
  }
  function player(view, i, count) {
    const card = tag('div', '', 'seat-card'), host = i === view.hostSeat, own = i === view.seat;
    const title = tag('strong', own ? 'You' : label(view, i));
    if (host) {
      const crown = tag('span', '♛ ', 'host-crown');
      crown.ariaLabel = 'Host'; crown.title = 'Host';
      title.prepend(crown);
    }
    const ready = view.ready[i] && view.connected[i];
    // An assigned opponent may still be considering the offer while playing the CPU.
    const absent = !view.team && view.occupied?.[i] && view.disconnectedAt?.[i] === null ? 'Joining…' : 'Offline';
    const status = !view.connected[i] ? absent : view.reviewing?.[i] ? 'Results' : host ? 'Hosting' : ready ? 'Ready' : 'Choosing';
    card.dataset.state = status;
    const state = tag('small', '');
    state.append(tag('span', status));
    if (count) state.append(tag('span', ' · ' + count + (count === 1 ? ' ubu' : ' ubus')));
    card.append(portrait(view, i), title, state);
    return card;
  }
  let newsTimer;
  function notice(text) {
    clearTimeout(newsTimer);
    const el = $('room-news');
    el.textContent = text; el.hidden = !text;
    if (text) newsTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }
  function updateRoom(prev, view) {
    const ready = $('room-ready'), host = view.hostSeat === view.seat;
    ready.disabled = !view.connected[view.seat] || !view.counts[view.seat];
    ready.setAttribute('aria-pressed', String(view.ready[view.seat]));
    $('roster-dialog').toggleAttribute('data-host', host);
    if (!prev) return;
    const ids = v => v.sides.map((_, i) => seatNumber(v, i));
    const before = ids(prev), now = ids(view), messages = [];
    let cue;
    before.forEach((id, i) => {
      if (!now.includes(id)) messages.push(label(prev, i) + ' left');
    });
    now.forEach((id, i) => {
      const j = before.indexOf(id), name = i === view.seat ? 'You' : label(view, i);
      if (j < 0) { messages.push(name + ' joined'); cue = 'join'; }
      else if (prev.sides[j] !== view.sides[i]) messages.push(name + ' switched to ' + (view.sides[i] ? 'Amethyst' : 'Saffron'));
      else if (view.ready[i] && !prev.ready[j]) cue = 'ready';
      else if (i === view.seat && prev.counts[j] > view.counts[i] && now.length > before.length) messages.push('Your lineup was shortened to fit');
    });
    if (before[prev.hostSeat] !== now[view.hostSeat]) messages.push(host ? 'You’re hosting' : label(view, view.hostSeat) + ' is hosting');
    if (prev.mode !== view.mode || prev.rink.size !== view.rink.size || prev.rink.goals !== view.rink.goals) messages.push('Rules changed');
    if (messages.length) notice(messages.join(' · '));
    if (cue) ububallArcade.cue(cue);
  }
  function duel(view) {
    const v = view.state, other = 1 - v.seat, here = v.occupied[other];
    $('lobby-players').replaceChildren(tag('b', 'VS', 'block'), here ? player(v, other) : tag('strong', 'Waiting for player'));
    $('duel-wait').replaceChildren(tag('strong', v.ready[other] && v.connected[other] ? 'Taking the ice…' : 'Waiting for ' + (here ? label(v, other) : 'an opponent'), 'block'),
      tag('p', 'Their lineup is revealed at kickoff.'));
  }
  function invite(url, arcade = false) {
    const dialog = $('invite-sheet'), link = $('invite-url'), feedback = $('invite-feedback');
    const inActivity = arcade && window.ubuActivity;
    dialog.querySelector('label').textContent = inActivity ? 'Ask a friend in this Activity to select Join room in Arcade and paste this link.'
      : arcade ? 'Share this link with one friend.' : 'Anyone with the link can join before kickoff.';
    $('invite-title').textContent = arcade ? 'Invite a friend' : 'Invite players';
    const native = window.ubuPlatform?.isNative;
    link.value = url; feedback.textContent = '';
    $('invite-close').onclick = () => dialog.close();
    $('invite-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(url); feedback.textContent = 'Link copied'; }
      catch { link.focus(); link.select(); feedback.textContent = 'Select and copy the link above.'; }
    };
    $('invite-share').hidden = !(native ? window.ubuPlatform.canShare() : navigator.share);
    $('invite-share').onclick = async () => {
      const data = { title: 'Ububall', text: arcade ? 'Play Go with me in the Arcade' : 'Play in my Ububall room', url };
      try { await (native ? window.ubuPlatform.shareUrl(data) : navigator.share(data)); }
      catch (error) { if (error.name !== 'AbortError') feedback.textContent = 'Couldn’t share. Try Copy link.'; }
    };
    dialog.showModal();
    if (inActivity) $('invite-code').hidden = true;
    else void drawCode(url);
  }
  // The link as a code to scan. What draws it comes with the first invite; without it the link still works.
  async function drawCode(url) {
    const canvas = $('invite-code'), ready = await window.loadQrScript().then(() => true, () => false);
    if ($('invite-url').value !== url) return;
    canvas.hidden = !ready;
    if (!ready) return;
    const code = new QRCodeMinimal(0, 'M');
    code.addData(url); code.make();
    const n = code.getModuleCount(), ctx = canvas.getContext('2d');
    canvas.width = canvas.height = (n + 8) * 8;
    ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'black';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (code.isDark(y, x)) ctx.fillRect((x + 4) * 8, (y + 4) * 8, 8, 8);
    }
  }
  window.ububallLobby = { invite, notice, updateRoom, duel, player, label, portrait };
})();
