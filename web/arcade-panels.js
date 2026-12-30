'use strict';
// The pieces around the table use the same moulds as Home. Opposite edges
// of a seam share a cut, including when a row changes height on a phone.
function arcadePanels(root) {
  const rail = root.querySelector('.go-rail');
  const board = root.querySelector('#arcade-board');
  const { furnish, set, clamp } = ububallPanels;
  let dressed;
  const extent = () => [rail.clientWidth, rail.clientHeight, board.offsetWidth].join();
  function dress() {
    if (root.hidden || !rail.clientWidth) return;
    dressed = extent();
    const width = rail.querySelector('.go-panel').clientWidth, size = Math.min(width, rail.clientHeight * .75);
    const u = clamp(.46, size / 680, 1.55), join = Math.round(size * .052);
    const rise = Math.round(size * (rail.clientHeight < 550 ? .049 : .076));
    set(rail, { join, rise, 'board-side': board.offsetWidth });
    function outline(el, w, h) {
      if (el.matches('.game-key') && el.parentElement.offsetHeight > h * 2) return;
      const pair = el.parentElement.matches('.arcade-games, .arcade-seats, .arcade-friends, .arcade-reply, .arcade-versus');
      if (pair && el.parentElement.offsetHeight > h * 2) return; // One above the other.
      const left = pair && el.nextElementSibling, right = pair && el.previousElementSibling;
      const high = el.matches('[data-do="cpu"], .arcade-ask, .arcade-versus > button');
      const low = el.matches('.play-key, .arcade-reply > button');
      if (!pair && !high && !low) return;
      const a = right ? el.offsetLeft - el.parentElement.offsetLeft : 0;
      const base = x => h - (high ? rise * (a + x) / width : 0);
      const slope = x => low ? (1 - (a + x) / width) * rise : 0;
      return [[right ? join : 0, slope(right ? join : 0)], [w, slope(w)],
        [w - (left ? join : 0), base(w - (left ? join : 0))], [0, base(0)]];
    }
    // Give the letterer the usable span between the sloping ends of each key.
    const words = [...rail.querySelectorAll('.fit')];
    const spans = words.map(el => {
      const key = el.parentElement, style = getComputedStyle(key);
      const room = key.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return room * (el.classList.contains('block') ? .9 : .97);
    });
    words.forEach((el, i) => set(el, { most: spans[i] }));
    furnish(root.querySelector('.go-table'), u, outline);
    const speech = rail.querySelector('.arcade-question');
    if (speech) {
      const who = speech.previousElementSibling;
      const box = { w: speech.offsetWidth, h: speech.offsetHeight, x: speech.offsetLeft, y: speech.offsetTop };
      const person = { x: who.offsetLeft + who.offsetWidth / 2, y: who.offsetTop + who.offsetHeight * .6, r: who.offsetWidth * .41 };
      const unit = Math.min(u, box.h / 160);
      ububallSpeech.draw(speech, box, ububallSpeech.tail(box, person, unit), unit);
    }
  }
  const size = new ResizeObserver(() => { if (extent() !== dressed) dress(); });
  size.observe(rail);
  size.observe(board);
  document.fonts.ready.then(dress);
  return dress;
}
