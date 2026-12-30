'use strict';
// Each silhouette is readable with faces switched off. Leave the face as a
// separate miniature so a promoted pawn keeps its original eyes and voice.
const chessPieces = (() => {
  const pieces = {
    pawn: {
      face: [50, 47, 44],
      body: 'M29 81 Q39 75 39 66 A22 22 0 1 1 61 66 Q61 75 71 81Z',
      shine: 'M35 44 Q37 35 45 32',
      base: 23
    },
    knight: {
      face: [56, 51, 39],
      body: 'M21 81 Q44 66 40 51 L24 60 Q18 62 14 56 L9 48 27 23 27 9 42 17 53 7 54 16 Q80 19 87 48 L80 46 87 65 79 63 82 81Z',
      detail: '<path fill="var(--rim)" d="M54 20 Q79 24 82 42 L75 39 82 59 75 55 78 78 69 78Q75 34 54 20Z"/><circle fill="#191727" cx="20" cy="47" r="3"/>',
      shine: 'M19 38 32 24 32 19',
      base: 15
    },
    bishop: {
      face: [50, 53, 42],
      body: 'M24 81 Q37 73 36 65 C16 53 24 35 45 19 A7 7 0 1 1 55 19 L61 24 48 39 65 28 Q87 52 64 65 63 73 76 81Z',
      shine: 'M32 44 Q33 38 42 30',
      band: 'M32 67 H68',
      base: 17
    },
    rook: {
      face: [50, 46, 44],
      body: 'M20 81 27 68 27 46 18 39 18 15H32V26H43V15H57V26H68V15H82V39L73 46V68L80 81Z',
      shine: 'M24 21V36L29 39',
      band: 'M26 68H74',
      base: 14
    },
    queen: {
      face: [50, 51, 45],
      body: 'M23 81 30 66 13 21 36 36 50 10 64 36 87 21 70 66 77 81Z',
      detail: '<g fill="#fff4cd" stroke="#1b1623" stroke-width="3"><circle cx="13" cy="20" r="6"/><circle cx="50" cy="10" r="6"/><circle cx="87" cy="20" r="6"/></g>',
      shine: 'M22 35 30 55',
      band: 'M29 68H71',
      base: 13
    },
    king: {
      face: [50, 51, 47],
      body: 'M21 81 28 67 Q9 39 21 32 Q34 26 46 33 V23 H35 V13 H46 V4 H56 V13 H67 V23 H56 V33 Q70 26 81 32 Q92 39 72 67 L79 81Z',
      shine: 'M25 48 Q20 35 32 36',
      band: 'M26 68H74',
      base: 12
    }
  };
  function dress(node, type) {
    const role = arcadeChess.names[type];
    if (node.dataset.role === role) return;
    node.dataset.role = role;
    node.classList.add('chess-piece');
    node.querySelector('.chess-shell')?.remove();
    const { body, face: [x, y, size], shine, detail = '', band, base } = pieces[role];
    node.style.setProperty('--face-x', (x - size / 2) + '%');
    node.style.setProperty('--face-y', (y - size / 2) + '%');
    node.style.setProperty('--face-size', size + '%');
    node.insertAdjacentHTML('afterbegin', `<svg class="chess-shell" viewBox="0 0 100 100" aria-hidden="true">
      <g fill="var(--team)" stroke="#191427" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">
        <path d="${body}"/>
        <path d="${body}" fill="none" stroke="#271a354d" stroke-width="3" transform="translate(0 1)"/>
        <path d="M${base + 5} 80H${95 - base}L${100 - base} 89Q${102 - base} 94 ${96 - base} 94H${base + 4}Q${base - 2} 94 ${base} 89Z"/>
        ${band ? `<path d="${band}" stroke="var(--rim)" stroke-width="6"/>` : ''}
        <path d="M${base+5} 90H${95-base}" stroke="var(--rim)" stroke-width="5"/>
        <path d="${shine}M${base+7} 84H${76-base}" stroke="#fff" opacity=".6" fill="none"/>
      </g>${detail}</svg>`);
  }
  return { dress };
})();
