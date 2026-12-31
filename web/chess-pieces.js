'use strict';
// Each silhouette is readable with faces switched off. Leave the face as a
// separate miniature so a promoted pawn keeps its original eyes and voice.
const chessPieces = (() => {
  const INK = '#191427', IVORY = '#fff0c9';
  const pill = (half, top, height) => {
    const l = 50 - half, r = 50 + half, h = height / 2, c = Math.min(h, 5);
    return `M${l + c} ${top}H${r - c}Q${r} ${top} ${r} ${top + c}V${top + height - c}Q${r} ${top + height} ${r - c} ${top + height}H${l + c}Q${l} ${top + height} ${l} ${top + height - c}V${top + c}Q${l} ${top} ${l + c} ${top}Z`;
  };
  const disc = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`;
  // `parts` stack from back to front on a shared foot. Each is moulded on its own: lit from the upper
  // left, shaded at the lower right, then outlined. Small parts take a lighter hand. `face` is its centre and size.
  const pieces = {
    pawn: {
      foot: 32, face: [50, 41, 54],
      parts: [['M29 86Q37 80 36 70H64Q63 80 71 86Z'], [pill(23, 65, 10), undefined, true], [disc(50, 39.5, 27)]],
      shine: 'M31 36Q33 25 43 20'
    },
    knight: {
      foot: 35, face: [55, 47, 45],
      parts: [['M48 9Q58 1 67 9 79 8 81 19 91 22 89 34 98 41 92 51 98 62 90 70 92 80 84 86H56Z', 'var(--rim)'],
        ['M23 86Q43 72 40 58L28 65Q20 69 15 62L8 52Q6 48 9 44L26 23V9Q27 5 31 7L42 15Q48 11 55 11 75 14 80 40 84 64 77 86Z']],
      ink: 'M16 50h.1M14 60 22 55', shine: 'M18 41 32 24V16'
    },
    bishop: {
      foot: 34, face: [50, 51, 49],
      parts: [['M29 86Q37 81 36 72H64Q63 81 71 86Z'], [pill(25, 67, 10), undefined, true], [disc(50, 11, 6.5), IVORY, true],
        ['M50 14C67 24 78 37 78 50 78 63 67 70 50 70 33 70 22 63 22 50 22 37 33 24 50 14Z']],
      ink: 'M69 29 59 41', shine: 'M29 47Q31 36 41 27'
    },
    rook: {
      foot: 36, face: [50, 57, 47],
      parts: [['M22 86Q28 81 28 74L26 32H74L72 74Q72 81 78 86Z'],
        ['M20 9H33Q35 9 35 11V19H43V11Q43 9 45 9H55Q57 9 57 11V19H65V11Q65 9 67 9H80Q82 9 82 11V29Q82 35 76 35H24Q18 35 18 29V11Q18 9 20 9Z']],
      shine: 'M24.5 16V27'
    },
    queen: {
      foot: 36, face: [50, 54, 47],
      parts: [['M26 86Q31 81 30 72L13 25 35 38 50 13 65 38 87 25 70 72Q69 81 74 86Z'], [pill(25, 73, 9), undefined, true],
        [disc(13, 22, 7.5), IVORY, true], [disc(50, 11, 7.5), IVORY, true], [disc(87, 22, 7.5), IVORY, true]],
      shine: 'M22 38 30 61'
    },
    king: {
      foot: 38, face: [50, 54, 47],
      parts: [['M44 38V24H35V13H44V4H56V13H65V24H56V38Z', IVORY, true],
        ['M25 86Q30 81 29 72 10 55 15 41 21 28 37 31 46 33 50 39 54 33 63 31 79 28 85 41 90 55 71 72 70 81 75 86Z'], [pill(26, 73, 9), undefined, true]],
      shine: 'M22 52Q19 39 32 37'
    }
  };
  // Draw each role once. Every piece on the board, and any copy of the board, points at these.
  function mould([d, fill = 'var(--team)', small], id) {
    const dark = small ? 3 : 5.5, lit = small ? 2.2 : 3.2;
    return `<clipPath id="${id}"><path d="${d}"/></clipPath><g clip-path="url(#${id})" fill="none">
      <path d="${d}" fill="${fill}"/>
      <path d="${d}" stroke="${fill === IVORY ? '#c98f4e' : 'var(--shade)'}" stroke-width="${dark * 2}" stroke-opacity=".62" transform="translate(${-dark} ${-dark})"/>
      <path d="${d}" stroke="#fff" stroke-width="${lit * 2}" stroke-opacity=".42" transform="translate(${lit} ${lit})"/></g>
      <path d="${d}" fill="none" stroke="${INK}" stroke-width="4.6"/>`;
  }
  const defs = document.createElement('div');
  defs.innerHTML = '<svg width="0" height="0" style="position:absolute" aria-hidden="true">' + Object.entries(pieces).map(([role, { foot, parts, ink, shine }]) =>
    `<symbol id="chess-${role}" viewBox="0 0 100 100"><g stroke-linejoin="round" stroke-linecap="round">` +
    [...parts, [pill(foot, 84, 13), undefined, true]].map((part, i) => mould(part, 'chess-' + role + '-' + i)).join('') +
    (ink ? `<path d="${ink}" fill="none" stroke="${INK}" stroke-width="5"/>` : '') +
    `<path d="${shine}" fill="none" stroke="#fff" stroke-width="4.4" stroke-opacity=".8"/></g></symbol>`).join('') + '</svg>';
  document.body.append(defs.firstChild);

  function dress(node, type) {
    const role = arcadeChess.names[type];
    if (node.dataset.role === role) return;
    node.dataset.role = role;
    node.classList.add('chess-piece');
    node.querySelector('.chess-shell')?.remove();
    const [x, y, size] = pieces[role].face;
    node.style.setProperty('--face-x', (x - size / 2) + '%');
    node.style.setProperty('--face-y', (y - size / 2) + '%');
    node.style.setProperty('--face-size', size + '%');
    node.insertAdjacentHTML('afterbegin', `<svg class="chess-shell" viewBox="0 0 100 100" aria-hidden="true"><use href="#chess-${role}"/></svg>`);
  }
  return { dress };
})();
