/* One-shot stone effects. The parent supplies a clipped, 100-unit radius surface. */
'use strict';
const { getMarbleData, getObsidianData, getQuartzData, makeRng } = require('./generators.js');

const stoneColours = {
  marble: ['#ffdeaa', '#fff8e8'], granite: ['#d6e6ff', '#fff'], sandstone: ['#ffca77', '#fff5c2'],
  terrazzo: ['#ffbca7', '#fff'], obsidian: ['#9983ff', '#effaff'], quartz: ['#9cf4ff', '#fff']
};
const bounds = { x: -110, y: -110, width: 220, height: 220 };

function gradient(parent, add, id, attrs, stops) {
  const node = add(parent, 'linearGradient', { id, gradientUnits: 'userSpaceOnUse', ...attrs });
  for (const [offset, colour, opacity = 1] of stops)
    add(node, 'stop', { offset, 'stop-color': colour, 'stop-opacity': opacity });
  return node;
}

// Follow the actual veins from root to branch, or skim across the glass fracture lips.
// Both passes move in the material's own axes, including the smaller eye samples.
function illuminateStone({ part, role, space, r, ry, light, draw, id, hex, add, ease }) {
  const marble = part.key === 'marble';
  const { x, y, scale, c, s, transform } = space;
  const width = (role === 'mouth' ? Math.abs(c) * r + Math.abs(s) * ry : r) / scale;
  const height = (role === 'mouth' ? Math.abs(s) * r + Math.abs(c) * ry : r) / scale;
  const surface = add(light, 'g', { transform });
  const axis = { x1: x, y1: y, x2: x + (marble ? 0 : width), y2: y - (marble ? height : 0) };
  const front = gradient(surface, add, id, axis, marble
    ? [[0, '#fff0ce', .16], [.34, '#ffcd80', .95], [.5, '#fff'], [.66, '#fff8dc', 0]]
    : [[0, '#4922a7', 0], [.17, '#695fff', .9], [.34, '#64ecff'], [.45, '#fff'], [.6, '#fff'], [.75, '#92c7ff', 0]]);
  const veil = gradient(surface, add, id + '-veil', axis, marble
    ? [[.25, hex, 0], [.65, hex, .96]]
    : [[.04, '#080718', 0], [.34, '#6363ff', .29], [.46, '#8ec4ff', .35], [.55, '#100d2a', .69], [.68, '#040310', .96]]);
  add(surface, 'rect', { x: x - width, y: y - height, width: 2 * width, height: 2 * height, fill: 'url(#' + id + '-veil)' });
  const paint = 'url(#' + id + ')';
  const small = r < 32;
  if (marble) {
    const data = getMarbleData(true);
    add(surface, 'path', { d: data.veins, fill: paint, stroke: paint, 'stroke-width': small ? 4 : 1.5 });
    add(surface, 'path', { d: data.branches, stroke: paint, 'stroke-width': small ? 3.6 : 1.9,
      'stroke-linecap': 'round', fill: 'none' });
  } else {
    const data = getObsidianData(true);
    add(surface, 'path', { d: data.lips, stroke: paint, 'stroke-width': small ? 24 : 12, fill: 'none', opacity: .28 });
    add(surface, 'path', { d: data.lips, stroke: paint, 'stroke-width': small ? 11 : 3.6, fill: 'none' });
    add(surface, 'path', { d: data.glints, fill: paint });
  }
  draw.push(t => {
    const u = (marble ? ease(.01, .73, t) : ease(.1, .73, t)) * 2.4 - 1.7;
    const move = marble ? `translate(0 ${-height * u})` : `translate(${width * u} 0)`;
    front.setAttribute('gradientTransform', move);
    veil.setAttribute('gradientTransform', move);
  });
}

function terrazzo({ part, side, light, space, draw, add, hex, ease, pulse }) {
  const { paths, colors } = part.chips[side] || part.chips[0];
  const bed = add(light, 'rect', { ...bounds, fill: hex });
  draw.push(t => bed.setAttribute('opacity', 1 - ease(.52, .68, t)));
  paths.forEach((d, i) => {
    const shadow = add(light, 'g', { fill: '#170d24' });
    add(shadow, 'path', { d, transform: space.transform });
    const pieces = add(light, 'g');
    add(pieces, 'path', { d, transform: space.transform, fill: colors[i], stroke: '#fff8d4',
      'stroke-linejoin': 'round', 'stroke-width': 1.1 });
    const settle = .42 + i * .064;
    draw.push(t => {
      const lift = ease(.04, .24, t) * (1 - ease(settle - .1, settle, t));
      const bounce = pulse(t, settle, settle + .024, settle + .076);
      const dx = (i % 2 ? 1 : -1) * (9 + 4 * i) * lift;
      const dy = -(20 + 8 * Math.sin(19 * t + i)) * lift + bounce * 3;
      pieces.setAttribute('transform', `translate(${dx} ${dy}) rotate(${(5 - i * 3) * lift}) scale(${1 + .09 * lift})`);
      pieces.setAttribute('stroke-opacity', .43 * lift + bounce);
      pieces.setAttribute('opacity', 1 - ease(.62, .72, t));
      shadow.setAttribute('transform', `translate(${dx * .35} ${6 * lift})`);
      shadow.setAttribute('opacity', .4 * lift);
    });
  });
}

// Batch the small grains by arrival time so a full face only animates a few paths.
function granite({ light, r, side, draw, add, ease, pulse, star }) {
  const roll = makeRng(724 + side);
  const shade = add(light, 'rect', { ...bounds, fill: '#080e21' });
  draw.push(t => shade.setAttribute('opacity', .73 * (1 - ease(.09, .55, t))));
  const size = r > 100 ? 1 : r > 32 ? 1.8 : 3.2;
  const palette = ['#cfd7f9', '#1d1c32', '#ffd9ac', '#fff'];
  for (let i = 0; i < 16; i++) {
    let d = '';
    for (let j = 0; j < 70 / (size * size); j++) {
      const x = Math.round(roll() * 210 - 105), y = Math.round(roll() * 210 - 105);
      const w = Math.ceil((.5 + roll() * 2) * size), h = Math.ceil((.5 + roll() * 1.6) * size);
      const skew = Math.round((roll() - .5) * w * 2);
      d += `M${x} ${y}l${w + skew} -${h} ${w} ${h} ${skew - w} ${h}Z`;
    }
    const layer = add(light, 'path', { d, fill: palette[i % 4] });
    const peak = .16 + i * .023;
    draw.push(t => {
      const drop = 1 - ease(peak - .1, peak, t);
      layer.setAttribute('transform', `translate(${drop * (i % 2 ? 11 : -11)} ${-27 * drop})`);
      layer.setAttribute('opacity', .92 * pulse(t, peak - .095, peak, peak + .21));
    });
  }
  for (let i = 0; i < (r > 100 ? 9 : 4); i++) {
    const a = i * 2.4 + side + .43, distance = 69 + roll() * 19;
    const glint = add(light, 'path', { d: star, fill: '#fff' });
    const peak = .39 + i * .033;
    draw.push(t => {
      const flash = pulse(t, peak - .065, peak, peak + .14);
      glint.setAttribute('transform', `translate(${Math.cos(a) * distance} ${Math.sin(a) * distance}) scale(${flash * size * 9})`);
    });
  }
}

function sandstone({ light, id, r, side, draw, add, ease }) {
  const roll = makeRng(569 + side);
  const dust = gradient(light, add, id, { x1: -100, x2: 90, y1: 0, y2: 30 },
    [[0, '#ffdf99', 0], [.32, '#ffdea1', .12], [.64, '#ffcd81', .68], [1, '#713919', .48]]);
  add(light, 'rect', { ...bounds, fill: 'url(#' + id + ')' });
  draw.push(t => dust.setAttribute('gradientTransform', `translate(${380 * ease(.04, .78, t) - 170} 0)`));
  const size = r > 100 ? 1 : r > 32 ? 1.7 : 3;
  for (let i = 0; i < 9; i++) {
    let d = '';
    for (let j = 0; j < 115 / size; j++) {
      const x = Math.round((roll() + roll() - 1) * 94), y = Math.round(roll() * 230 - 115);
      d += `M${x} ${y}l${(roll() * 4 * size).toFixed(1)} -.5`;
    }
    const sand = add(light, 'path', { d, fill: 'none', stroke: ['#fff5d7', '#733516', '#ffce76'][i % 3],
      'stroke-width': size * (i % 3 ? .92 : 1.45), 'stroke-linecap': 'round', opacity: .83 });
    draw.push(t => {
      const u = ease(.018 * i, .61 + .019 * i, t);
      sand.setAttribute('transform', `translate(${392 * u - 196} ${19 * Math.sin(u * 6 + i)}) skewX(-12)`);
    });
  }
}

function quartz({ light, space, r, ry, draw, add, hex, ease, pulse, star }) {
  const { x, y, scale, transform } = space;
  const bed = add(light, 'rect', { ...bounds, fill: hex });
  draw.push(t => bed.setAttribute('opacity', 1 - ease(.31, .64, t)));
  const crystals = add(light, 'g', { transform });
  const reach = Math.hypot(r, ry) / scale;
  for (const [i, prism] of getQuartzData(true).prisms.entries()) {
    const { cx, cy, h, base, tip, f1, f2, flank, outl } = prism;
    if (Math.hypot(cx - x, cy - y) > reach + h) continue;
    const crystal = add(crystals, 'g');
    const face = add(crystal, 'path', { d: f1, fill: '#c9faff' });
    add(crystal, 'path', { d: flank, fill: '#15183f', opacity: .34 });
    add(crystal, 'path', { d: f2, fill: '#fff', opacity: .92 });
    add(crystal, 'path', { d: outl, fill: 'none', stroke: '#f1ffff', 'stroke-width': r < 32 ? 2.6 : 1.4 });
    const glint = add(crystal, 'path', { d: star, fill: '#fff' });
    // Start just inside a small sample when the prism's real base lies outside it.
    const reachRatio = r > 100 ? 1 : Math.min(1, .6 * reach / Math.max(1, Math.hypot(base[0] - x, base[1] - y)));
    const bx = x + (base[0] - x) * reachRatio, by = y + (base[1] - y) * reachRatio;
    const start = .035 + (i * 7 % 13) * .016;
    draw.push(t => {
      const growth = ease(start, start + .36, t);
      const flash = pulse(t, start + .27, start + .39, start + .56);
      crystal.setAttribute('transform', `translate(${bx} ${by}) scale(${growth}) translate(${-bx} ${-by})`);
      face.setAttribute('opacity', .28 + .54 * flash);
      glint.setAttribute('transform', `translate(${tip[0]} ${tip[1]}) scale(${flash * tip[2] * 6})`);
    });
  }
}

function drawStone(options) {
  const key = options.part.key;
  if (key === 'granite') granite(options);
  else if (key === 'sandstone') sandstone(options);
  else if (key === 'terrazzo') terrazzo(options);
  else if (key === 'quartz') quartz(options);
  else illuminateStone(options);
}

module.exports = { stoneColours, drawStone };
