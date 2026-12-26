'use strict';
/* The scoreboard and the bar of controls under the rink (docs/rink-stage.md, decision 18). Both are laid out in one unit, --m: a
   pixel of the 1910 x 991 design on one row, or of the phone designs. This picks the arrangement, `.stadium[data-bar]`, paints
   the keys, and drops event tabs from under the score. ububall.js writes the words and numbers, and the styles are in
   ububall-hud.css. */
globalThis.ububallHud = (() => {
  function create({ $, state }) {
    const { body } = document, { furnish } = ububallPanels, stadium = document.querySelector('.stadium');
    const parts = ['.scoreboard', '.stadium-actions', '#viewer-finish'].map(part => stadium.querySelector(part)), [board] = parts, own = $('hud-own');
    const upright = matchMedia('(orientation: portrait)'), sideways = matchMedia('(orientation: landscape) and (pointer: coarse) and (max-height: 600px)');
    const roomy = matchMedia('(min-width: 68rem) and (orientation: landscape) and (min-height: 32.5625rem) and (not ((pointer: coarse) and (max-height: 600px)))');
    // The team cards stand beside the rink, so the bar only shows the skater picked.
    const benched = () => roomy.matches && !body.classList.contains('sidebars-hidden') && !body.classList.contains('tabletop');

    // ---- The arrangement: `row` on one line, `stack` on two on an upright phone, or `side` down one side of a sideways one. ----
    // Tabletop measures and paints the two bands as seats change, even under Settings.
    const covered = () => body.dataset.over && !body.classList.contains('tabletop');
    let unit = 1;
    function fit() {
      const { shot } = body.dataset, playing = shot === 'match';
      if (covered()) return;
      if (!playing && shot !== 'replay') {
        if (stadium.dataset.bar) { delete stadium.dataset.bar; stadium.style.removeProperty('--m'); }
        return;
      }
      // Between two players, the bar runs along the edge the planner sits at: y for the top and bottom, x for the sides.
      const axis = body.classList.contains('tabletop') ? body.dataset.tabletopAxis : '', turned = axis === 'x';
      const along = turned ? stadium.clientHeight : stadium.clientWidth, deep = turned ? stadium.clientWidth : stadium.clientHeight;
      if (!along || !deep) return;
      const standing = Boolean(state.fieldView?.portrait), count = Math.max(3, own.childElementCount), face = count > 6 ? 66 : count > 4 ? 78 : 92, start = axis || count > 4 ? 380 : 446;
      // Two bands take twice the room, so between two players one along the long side keeps to a line even on a phone.
      const row = playing ? Math.min(axis ? Math.max(deep / 991, .56) : deep / 991, along / (870 + (benched() ? 276 : count * face) + start)) : Math.max(.56, Math.min(deep / 991, along / 1380));
      const how = axis ? (along > deep ? 'row' : 'stack') : playing && sideways.matches && !standing ? 'side' : upright.matches || playing && row < .6 ? 'stack' : 'row';
      unit = how === 'row' ? row : how === 'side' ? Math.min(deep / 390, along / 844) : Math.min(along / 390, Math.max(.8, deep / 844));
      stadium.dataset.bar = how;
      stadium.style.setProperty('--others', $('hud-others').childElementCount || 1);
      for (const [name, value] of [['--m', unit.toFixed(4) + 'px'], ['--across', Math.min(along - 16 * Math.min(unit, 1), 467 * unit).toFixed(1) + 'px'], ['--face', face], ['--start', start]]) stadium.style.setProperty(name, value);
    }

    // ---- Paint. A key is painted again when the bar changes size, or when one of them changes its looks. ----
    const keys = parts.flatMap(part => [...part.querySelectorAll('.cut-key')]);
    const names = [$('home-label'), $('opponent-label')];
    let looks = '';
    // A long name gets smaller, or takes two lines where that leaves it bigger, before it is cut short.
    function fitName(el) {
      const range = document.createRange(), pad = 2 * parseFloat(getComputedStyle(el).paddingLeft), wide = el.clientWidth - pad - 1, high = el.parentElement.clientHeight - parseFloat(getComputedStyle(el.parentElement).paddingBottom);
      range.selectNodeContents(el);
      const lines = () => [...range.getClientRects()], set = (fit, two = false, short = false) => { el.style.setProperty('--fit', fit.toFixed(3)); el.classList.toggle('two', two); el.classList.toggle('short', short); };
      set(1);
      const one = Math.min(1, wide / Math.max(1, ...lines().map(row => row.width)));
      let two = 0;
      if (one < .8 && /\S\s+\S/.test(el.textContent)) for (const fit of [.9, .85, .8, .75, .7, .65, .6]) {
        set(fit, true);
        const rows = lines();
        if (rows.length <= 2 && Math.max(...rows.map(row => row.width)) <= wide && rows.length * rows[0].height <= high * 1.12) { two = fit; break; }
      }
      set(Math.max(two, one, .62), two > one, Math.max(two, one) < .62);
    }
    function dress(again = false) {
      const how = stadium.dataset.bar;
      if (!how || covered()) return;
      const now = keys.map(el => [el.hidden, el.disabled, el.ariaPressed, el.textContent].join()).join('|') + names.map(el => el.textContent);
      if (!again && now === looks) return;
      looks = now;
      for (const el of names) fitName(el);
      const u = how === 'row' ? unit : unit * .56;
      for (const part of parts) furnish(part, u);
    }
    const sized = new ResizeObserver(() => dress(true));
    for (const part of parts) sized.observe(part);
    document.fonts?.ready.then(() => dress(true));

    // The rules the logo names: built-in ones by their rules, or Custom.
    function showMode(rules) {
      const id = ububallMatch.builtInId(rules) ?? ububallRules.sizedOf(rules)?.mode;
      // Tour lessons on rules of their own read Tour rather than Custom.
      const parts = id ? ububallMatch.RULES.filter(rule => ububallMatch.rule(id, rule)) : [state.touring ? 'tour' : 'custom'];
      $('mode-tags').replaceChildren(...parts.map(rule => {
        const name = rule[0].toUpperCase() + rule.slice(1), tag = Object.assign(document.createElement('span'), { className: 'bug-mode', title: name });
        tag.dataset.rule = rule;
        tag.append(Object.assign(document.createElement('span'), { textContent: name }), Object.assign(document.createElement('b'), { textContent: name[0] }));
        return tag;
      }));
    }

    // ---- Event tabs drop from under the score one at a time: goals, cards, warnings, power plays, match point. A tab about a
    // side (`team`) hangs under that side's plate; `colour` paints it in that side's colour, otherwise it is amber. ----
    // A part's place in the scoreboard's own layout, before any turn: tabletop turns the scoreboard.
    function boxOf(node) {
      const offset = el => { let x = 0, y = 0; for (; el; el = el.offsetParent) { x += el.offsetLeft; y += el.offsetTop; } return { x, y }; };
      const at = offset(node), origin = offset(board), left = at.x - origin.x, top = at.y - origin.y;
      return { left, top, bottom: top + node.offsetHeight, width: node.offsetWidth, height: node.offsetHeight };
    }
    const tabs = [], hung = $('bug-tab');
    let tabTimer = 0;
    function tab(text, { team = null, colour = false } = {}) {
      tabs.push({ text, team, colour });
      if (!tabTimer) nextTab();
    }
    function nextTab() {
      const next = tabs.shift();
      if (!next) { hung.classList.remove('show'); tabTimer = 0; return; }
      hung.textContent = next.text; hung.dataset.tone = next.colour ? (next.team ? 'away' : 'home') : '';
      const plate = boxOf(board.querySelector(next.team ? '.bug-away' : '.bug-home')), middle = next.team === null ? board.offsetWidth / 2 : plate.left + plate.width / 2;
      hung.style.left = Math.max(hung.offsetWidth / 2, Math.min(board.offsetWidth - hung.offsetWidth / 2, middle)) + 'px';
      hung.style.top = plate.bottom + 'px';
      // Where the logo, turn or other skaters sit in a row under the score, the tab covers that row while it shows.
      const foot = plate.bottom + hung.offsetHeight;
      for (const part of board.querySelectorAll('.bug-left, .bug-status, .other-skaters, #hud-others')) {
        const box = boxOf(part);
        part.classList.toggle('under-tab', box.height > 0 && box.top < foot && box.bottom > plate.bottom);
      }
      hung.classList.add('show');
      tabTimer = setTimeout(() => {
        hung.classList.remove('show');
        for (const part of board.querySelectorAll('.under-tab')) part.classList.remove('under-tab');
        tabTimer = setTimeout(nextTab, 300);
      }, 2600);
    }

    return { fit, dress, showMode, tab };
  }
  return { create };
})();
