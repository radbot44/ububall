'use strict';
// Presentation only. Never hold up a control, turn or navigation for a cue.
const ububallArcade = (() => {
  const system = matchMedia('(prefers-reduced-motion: reduce)');
  const key = 'ububall-reduced-motion';
  let reduced = false, song, previousResult, last = -Infinity, lastRound = -Infinity;
  try { reduced = localStorage.getItem(key) === 'on'; } catch {}
  const animations = new Set();
  const motion = Object.assign(new EventTarget(), {
    set(on) {
      reduced = on;
      try { localStorage.setItem(key, on ? 'on' : 'off'); } catch {}
      syncMotion();
    }
  });
  Object.defineProperties(motion, {
    system: { get: () => system.matches },
    matches: { get: () => reduced || system.matches }
  });
  function syncMotion() {
    document.documentElement.toggleAttribute('data-reduced', motion.matches);
    if (motion.matches) for (const animation of animations) animation.cancel();
    motion.dispatchEvent(new Event('change'));
  }
  syncMotion();
  system.addEventListener('change', syncMotion);
  function animate(el, frames, duration, delay = 0) {
    if (!el?.animate || motion.matches || document.hidden) return;
    const animation = el.animate(frames, { duration, delay, easing: 'cubic-bezier(.22,.72,.33,1)', fill: 'backwards' });
    animations.add(animation);
    animation.oncancel = animation.onfinish = () => animations.delete(animation);
    return animation;
  }
  function cue(name) {
    if (document.hidden || window.__ubuBench?.flags.noAudio) return;
    const now = performance.now();
    if (now - last < 45 && !['win', 'out', 'advance', 'upset', 'join', 'ready', 'challenge', 'matched'].includes(name)) return;
    last = now;
    window.ubuAudio?.playInterface(name);
  }
  // Touch browsers can defer :active until the tap is complete. Track the
  // primary finger without capturing it or interfering with scroll and click.
  const keyImpact = el => getComputedStyle(el).getPropertyValue('--key-impact').trim();
  let heldKey;
  function releaseKey(event) {
    if (!heldKey || (event.pointerId != null && event.pointerId !== heldKey.id)) return;
    heldKey.button.classList.remove('key-held');
    heldKey = null;
  }
  document.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.pointerType !== 'touch') return;
    const button = event.target.closest('button, .button');
    if (!button || button.disabled || !keyImpact(button)) return;
    heldKey = { button, id: event.pointerId };
    button.classList.add('key-held');
  }, true);
  document.addEventListener('pointerup', releaseKey, true);
  document.addEventListener('pointercancel', releaseKey, true);
  window.addEventListener('blur', releaseKey);
  const tabs = '.site-nav, .result-board nav, .t-views, .t-setup-tabs, .print-board nav, .setting-pill, #pause-menu nav, [role=tablist]';
  document.addEventListener('click', event => {
    if (!event.isTrusted || document.hidden) return;
    const btn = event.target.closest('button, .button, .site-nav a');
    if (!btn || btn.matches(':disabled, [aria-disabled=true]')) return;
    // A file label forwards its click to the enclosed input. Count it once.
    if (btn.tagName === 'LABEL' && event.target !== btn.control) return;
    const impact = keyImpact(btn);
    cue(impact === 'medium' ? 'deep' : 'press');
    if (btn.id !== 'setting-haptics') window.ubuPlatform?.haptic(impact || 'light');
    if (motion.matches || btn.matches('#pause-mute, #setting-motion, .t-cup-actions .t-tool')) return;
    const group = btn.closest(tabs);
    if (group) {
      const from = group.querySelector('[aria-pressed=true], [aria-selected=true], [aria-current=page], .is-on');
      if (from && from !== btn) {
        const start = from.getBoundingClientRect();
        requestAnimationFrame(() => {
          const to = group.querySelector('[aria-pressed=true], [aria-selected=true], [aria-current=page], .is-on');
          if (!to || to === from || motion.matches || !group.isConnected) return;
          const end = to.getBoundingClientRect(), bounds = group.getBoundingClientRect();
          if (!start.width || !end.width) return;
          const bar = document.createElement('span');
          bar.className = 'arcade-tab-line';
          bar.setAttribute('aria-hidden', 'true');
          bar.style.width = end.width + 'px';
          bar.style.left = end.left - bounds.left + group.scrollLeft + 'px';
          bar.style.top = end.bottom - bounds.top + group.scrollTop - 3 + 'px';
          group.append(bar);
          const slide = animate(bar, [
            { translate: (start.left - end.left) + 'px ' + (start.bottom - end.bottom) + 'px', scale: (start.width / end.width) + ' 1' },
            { translate: '0 0', scale: 1, opacity: 1, offset: .76 }, { opacity: 0 }
          ], 210);
          if (slide) slide.finished.then(() => bar.remove(), () => bar.remove());
          else bar.remove();
        });
      }
    }
    // Cabinet keys already travel inside a stationary socket.
    if (impact) return;
    const replay = btn.closest('.replay-bar, #film-room, #viewer-finish');
    animate(btn, [{ scale: 1 }, { scale: .95, offset: .3 }, { scale: 1.025, offset: .72 }, { scale: 1 }], replay ? 115 : 165);
  }, true);
  function settle(slot) {
    const el = document.querySelectorAll('.formation-pick .formation-art')[slot];
    animate(el, [{ translate: '0 -10px', scale: .8 }, { translate: '0 2px', scale: 1.08 }, { scale: 1, translate: '0 0' }], 235);
    cue('press');
  }
  function burst(host, count) {
    if (!host || motion.matches || document.hidden) return;
    const spray = document.createElement('div');
    spray.className = 'arcade-spray';
    spray.setAttribute('aria-hidden', 'true');
    host.append(spray);
    const height = host.clientHeight;
    for (let i = 0; i < count; i++) {
      const flake = document.createElement('i');
      flake.style.left = i * 37 % 100 + '%';
      flake.style.background = ['#ffdd56', '#ff9854', '#5ddac0', '#fcf1ce'][i % 4];
      spray.append(flake);
      animate(flake, [{ transform: 'translateY(-14px)', opacity: 0 }, { opacity: .93, offset: .12 },
        { transform: 'translate(' + (i % 2 ? 30 : -30) + 'px,' + height + 'px) rotate(' + i * 97 + 'deg)', opacity: 0 }],
        610 + (i % 6) * 88, 50 + i % 8 * 21);
    }
    setTimeout(() => spray.remove(), 1340);
  }
  function win(host, tally) {
    if (previousResult === tally) return;
    previousResult = tally;
    cue('win');
    burst(host, 14);
  }
  function round(name) {
    const now = performance.now();
    // Multiple CPU results can arrive on the same frame.
    if (now - lastRound < 400 && name !== 'out') return;
    lastRound = now;
    cue(name);
    const panel = document.getElementById('tournament-panel');
    if (name === 'upset') {
      for (const target of document.querySelectorAll('.t-flash, .t-draw-note')) {
        animate(target, [{color:'#ffdf69',scale:1.055},{color:'#ffdf69',offset:.55},{scale:1}], 530);
      }
    } else if (name === 'out') {
      animate(panel.querySelector('.t-out'), [{ opacity: .25, translate: '0 9px' }, { opacity: 1, translate: '0 0' }], 310);
    }
  }
  function stopCup() { song?.stop(); song = null; }
  function cup(models, entrance) {
    stopCup();
    const hero = document.querySelector('.t-champion');
    if (entrance) {
      burst(hero, 39);
      animate(hero, [{ scale: .92, opacity: .25 }, { scale: 1.025, opacity: 1, offset: .72 }, { scale: 1 }], 350);
      hero?.querySelectorAll('.t-art').forEach((el, i) => animate(el, [{ translate: '0 12px', scale: .7 }, { translate: '0 -5px', scale: 1.09 }, { translate: '0 0', scale: 1 }], 300, 85 + i * 48));
      const beam = document.createElement('span');
      if (hero && !motion.matches) {
        beam.className = 'cup-sweep';
        hero.append(beam);
        setTimeout(() => beam.remove(), 1000);
      }
    }
    if (!document.hidden && !window.__ubuBench?.flags.noAudio) song = window.ubuAudio?.playTeamFanfare(models.map(m => m.voice));
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCup(); });
  return { motion, cue, win, cup, stopCup, settle, round };
})();
