'use strict';
// Draws web/assets/halftone*.svg, the newsprint dots printed on moulded surfaces and behind the page. An SVG without
// a size takes its box's, so the dots keep one pitch while their growth spans the whole surface. The same print as
// halftone() in web/ububall-mould.js, in steps too fine to see: each step sets two neighbouring sizes side by side, so
// a wide panel shows no bands.
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const STEPS = 24, LEAN = 38;
// undo: the CSS skewX of the plate it is printed on, taken back out so the dots stay round and in line.
const SLATE = { dark: '#0000002e', bright: '#ffffff12' };
const PRINTS = {
  halftone: { dark: '#00000026', bright: '#ffffff47' },
  'halftone-slate': SLATE,
  'halftone-slate-14': { ...SLATE, undo: 14 },
  'halftone-slate-6': { ...SLATE, undo: 6 },
  'halftone-slate-3': { ...SLATE, undo: 3 },
  'halftone-page': { dark: '#0000002e', bright: '#ffffff05', pitch: 13 }
};
for (const [name, { dark, bright, pitch = 8, undo = 0 }] of Object.entries(PRINTS)) {
  const cell = +(pitch * Math.SQRT2).toFixed(2), mid = cell / 2, defs = [], bands = [];
  for (const [tone, side] of [[dark, 1], [bright, -1]]) for (let i = 1; i <= STEPS; i++) {
    const id = (side > 0 ? 'a' : 'b') + i, step = 50 / STEPS;
    const size = v => (2 * pitch * .4 * (v / STEPS) ** .8).toFixed(2);
    defs.push(`<pattern id="${id}" width="${cell}" height="${cell}" patternUnits="userSpaceOnUse" patternTransform="skewX(${-LEAN})"><g stroke="${tone}" stroke-linecap="round"><use href="#c" stroke-width="${size(i - .5)}"/><use href="#m" stroke-width="${size(i)}"/></g></pattern>`);
    // The last step runs on past the edge, so the lean leaves no bare corner.
    const width = i === STEPS ? step + 150 : step, x = side > 0 ? 50 + (i - 1) * step : 50 - (i - 1) * step - width;
    bands.push(`<rect x="${+x.toFixed(3)}%" width="${+width.toFixed(3)}%" height="100%" fill="url(#${id})"/>`);
  }
  writeFileSync(join(__dirname, '..', 'web', 'assets', name + '.svg'), `<svg xmlns="http://www.w3.org/2000/svg"><defs><path id="c" d="M0 0h0M${cell} 0h0M0 ${cell}h0M${cell} ${cell}h0"/><path id="m" d="M${mid} ${mid}h0"/>${defs.join('')}</defs><g shape-rendering="crispEdges" style="transform-box:fill-box;transform-origin:50% 50%;transform:${undo ? `skewX(${undo}deg) ` : ''}skewX(${LEAN}deg)">${bands.join('')}</g></svg>\n`);
}
