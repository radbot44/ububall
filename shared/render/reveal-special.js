/* Surface motion and the short-lived bubbles and droplets above the face. */
'use strict';
const { getCrackleData, getMosaicData } = require('./generators.js');

const specialColours = {
  bubbled: ['#85faff', '#eeffff'], crackle: ['#b2f8ff', '#fff'],
  mosaic: ['#ffd285', '#fff3d7'], liquid: ['#4aceff', '#edffff']
};
const bounds = { x: -105, y: -105, width: 210, height: 210 };

function bubbled({ part, side, space, light, r, ry, hex, add, draw, ease, pulse }) {
  const bed = add(light, 'rect', { ...bounds, fill: hex });
  const foam = add(light, 'g', { transform: space.transform });
  const reach = Math.hypot(r, ry);
  const bubbles = part.bubbles[side].length ? part.bubbles[side] : part.bubbles[0];
  bubbles.forEach(({ x, y, r: size }, i) => {
    if (Math.hypot(x - space.x, y - space.y) > reach + size) return;
    const lens = add(foam, 'use', { href: '#' + part.lens });
    const start = .025 + (i * 5 % 13) * .017;
    const end = start + .24 + .03 * (i % 4);
    draw.push(t => {
      const grow = ease(start, end, t) + .12 * pulse(t, end - .11, end, end + .09);
      lens.setAttribute('transform', `translate(${x} ${y}) scale(${size * grow})`);
    });
  });
  draw.push(t => bed.setAttribute('opacity', 1 - ease(.52, .75, t)));
}

function popBubbles({ field, part, cx, cy, r, ry, side, role, add, draw, ease, pulse }) {
  const body = role === 'background';
  for (let i = 0; i < 2; i++) {
    const dir = (i ? 1 : -1) * (side ? -1 : 1);
    const size = (body ? 18 : Math.min(11, 5 + r * .14)) * (i ? .69 : 1);
    const puff = add(field, 'g');
    const lens = add(puff, 'use', { href: '#' + part.lens });
    const rays = add(puff, 'path', { d: 'M0 -7v-4M6 -3l4 -2M6 3l4 2M0 7v4M-6 3l-4 2M-6 -3l-4 -2',
      fill: 'none', stroke: '#dfffff', 'stroke-width': 1.3, 'stroke-linecap': 'round' });
    const pop = .55 + .14 * i + side * .045;
    draw.push(t => {
      const rise = ease(pop - .39, pop, t);
      const x = cx + dir * (r * .53 + 11 * Math.sin(rise * Math.PI + i));
      const y = cy - .41 * ry - rise * (body ? 73 : .57 * ry + 26);
      puff.setAttribute('transform', `translate(${x} ${y})`);
      lens.setAttribute('transform', 'scale(' + size * ease(pop - .39, pop - .22, t) * (1 - ease(pop, pop + .025, t)) + ')');
      rays.setAttribute('opacity', pulse(t, pop - .018, pop + .024, pop + .135));
      rays.setAttribute('transform', 'scale(' + (size / 10) * (.65 + ease(pop, pop + .1, t)) + ')');
    });
  }
}

function crackle({ part, space, light, r, ry, hex, add, draw, ease, id, role }) {
  const glass = add(light, 'g', { transform: space.transform });
  const { x, y, scale } = space;
  const reach = Math.hypot(r, ry) / scale;
  const { junctions } = getCrackleData(true);
  let best = Infinity, cx = x, cy = y;
  for (const [px, py] of junctions) {
    const distance = Math.hypot(px - x, py - y);
    if (distance < best) { best = distance; cx = px; cy = py; }
  }
  const radius = Math.max(1, reach + best);
  const expand = [];
  function front(name, stops) {
    const gradient = add(glass, 'radialGradient', { id: id + name, gradientUnits: 'userSpaceOnUse', cx, cy, r: 1 });
    for (const [offset, colour, opacity] of stops)
      add(gradient, 'stop', { offset, 'stop-color': colour, 'stop-opacity': opacity });
    expand.push(gradient);
    return 'url(#' + id + name + ')';
  }
  const veil = front('-veil', [[0, hex, 0], [.66, hex, .04], [.9, hex, .95]]);
  add(glass, 'rect', { x: x - reach, y: y - reach, width: reach * 2, height: reach * 2, fill: veil });
  const spark = front('-spark', [[0, '#20182b', 0], [.55, '#12152d', .91], [.71, '#87e5ff', .98],
    [.76, '#efffff', 1], [.83, '#fff', 1], [.91, '#fff', 0]]);
  const width = r < 32 ? 10 : role === 'mouth' ? 7 : 4;
  add(glass, 'use', { href: '#' + part.cells, stroke: spark, 'stroke-width': width * 2.4, opacity: .33 });
  add(glass, 'use', { href: '#' + part.cells, stroke: spark, 'stroke-width': width });
  draw.push(t => {
    const u = ease(.04, .72, t);
    for (const gradient of expand) gradient.setAttribute('r', 1 + radius * u * (1.16 + .66 * u));
  });
}

function mosaic({ light, space, r, ry, hex, add, draw, ease }) {
  const bed = add(light, 'rect', { ...bounds, fill: '#100f21' });
  const grid = add(light, 'g', { transform: space.transform });
  const reach = Math.hypot(r, ry) / space.scale;
  // Neighbouring tiles share a horizontal hinge and turn in small groups.
  const groups = new Map();
  for (const { x, y, poly, isWhite, bucket } of getMosaicData(true).pieces) {
    const dx = x - space.x, dy = y - space.y;
    if (Math.hypot(dx, dy) > reach + 15) continue;
    const step = Math.floor(dx * 4 / reach);
    const key = y + '/' + step;
    if (!groups.has(key)) groups.set(key, { y, step, tiles: '', bright: '', dark: '' });
    const group = groups.get(key);
    group.tiles += poly;
    if (bucket >= 1) group[isWhite ? 'bright' : 'dark'] += poly;
  }
  for (const { y, step, tiles, bright, dark } of groups.values()) {
    const row = add(grid, 'g');
    const faces = add(row, 'path', { d: tiles, stroke: '#ffefd0', 'stroke-width': 1.15 });
    if (bright) add(row, 'path', { d: bright, fill: '#fff', opacity: .32 });
    if (dark) add(row, 'path', { d: dark, fill: '#000', opacity: .32 });
    const peak = .36 + .19 * (y - space.y) / reach + .028 * step;
    let lastFlip;
    draw.push(t => {
      const flip = ease(peak - .14, peak + .14, t);
      // Before and after its turn a row holds the same pose, including when scrubbing backwards.
      if (flip === lastFlip) return;
      const height = Math.abs(Math.cos(flip * Math.PI));
      row.setAttribute('transform', `translate(0 ${y * (1 - height)}) scale(1 ${height})`);
      faces.setAttribute('stroke-opacity', .14 + .86 * Math.sin(flip * Math.PI));
      if (lastFlip === undefined || (lastFlip < .5) !== (flip < .5)) {
        faces.setAttribute('fill', flip < .5 ? '#263146' : hex);
        row.setAttribute('opacity', flip < .5 ? .7 : 1);
      }
      lastFlip = flip;
    });
  }
  draw.push(t => bed.setAttribute('opacity', 1 - ease(.57, .78, t)));
}

// Keep the splash and the clipped wave crests centred on the same point.
function impact(role, side) {
  if (role === 'background') return [0, -70];
  if (role === 'irises' || role === 'eyes') return [side ? 50 : -50, -54];
  return [side ? 12 : -12, 0];
}

function liquid({ light, role, side, r, add, draw, ease, pulse }) {
  const [x, y] = impact(role, side);
  const pool = add(light, 'g', { transform: `translate(${x} ${y}) scale(1 .61)`, fill: 'none' });
  for (let i = 0; i < 3; i++) {
    const width = r < 32 ? 8 : r < 100 ? 5 : 2.6;
    const ring = add(pool, 'g');
    const trough = add(ring, 'circle', { stroke: '#032d50', 'stroke-width': width * 2.7, opacity: .68 });
    const crest = add(ring, 'circle', { stroke: '#eaffff', 'stroke-width': width });
    const start = .235 + .095 * i;
    draw.push(t => {
      const wave = ease(start, start + .47, t);
      const radius = (role === 'background' ? 183 : 164) * Math.sqrt(wave);
      ring.setAttribute('opacity', pulse(t, start, start + .095, start + .48));
      trough.setAttribute('r', radius);
      crest.setAttribute('r', radius + width * .66);
    });
  }
}

function splash({ field, cx, cy, r, ry, role, side, add, draw, ease, pulse }) {
  const [dx, dy] = impact(role, side);
  const x = cx + dx * r / 100, y = cy + dy * ry / 100;
  const size = Math.min(13, 5 + r * .083);
  const drop = add(field, 'g');
  add(drop, 'path', { d: 'M0 -1.7C-.18 -.88 -1 -.3 -1 .32A1 1 0 0 0 1 .32C1 -.3 .18 -.88 0 -1.7Z',
    stroke: '#e6ffff', 'stroke-width': .12, fill: '#32b8f0' });
  add(drop, 'ellipse', { cx: -.39, cy: .05, rx: .19, ry: .32 });
  draw.push(time => {
    const t = time - .055 * side, fall = Math.min(1, Math.max(0, (t - .04) / .2));
    const py = y - (1 - fall * fall) * Math.min(80, y - 12);
    drop.setAttribute('transform', `translate(${x} ${py}) scale(${size * (1 - ease(.236, .274, t))})`);
    drop.setAttribute('opacity', ease(.04, .09, t));
  });
  for (let i = 0; i < 6; i++) {
    const bead = add(field, 'ellipse', { rx: size * .29, ry: size * .43, fill: i % 3 ? '#92ebff' : '#fff',
      stroke: '#edffff', 'stroke-width': .9 });
    const vx = (i % 2 ? 1 : -1) * (1.4 + Math.floor(i / 2) * 1.51) * size;
    const height = size * (3.9 - Math.floor(i / 2) * 1.1);
    draw.push(time => {
      const t = time - side * .055, u = Math.max(0, Math.min(1, (t - .24) / .36));
      bead.setAttribute('transform', `translate(${x + vx * u} ${y - 4 * height * u * (1 - u)}) rotate(${vx * .8 * (1 - 2 * u)})`);
      bead.setAttribute('opacity', pulse(t, .24, .324, .6));
    });
  }
}

const painters = { bubbled, crackle, mosaic, liquid };
function drawSpecial(options) {
  painters[options.part.key](options);
}

module.exports = { specialColours, drawSpecial, splash, popBubbles };
