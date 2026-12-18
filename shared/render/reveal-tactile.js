/* First-open movements of grain, pile and cloth. Coordinates are in local radii of 100. */
'use strict';
const { makeRng, getCarbonData } = require('./generators.js');

const tactileColours = {
  woodgrain: ['#e9ab64', '#ffdda4'], velvet: ['#ff88b9', '#ffe4ee'],
  satin: ['#bcbbff', '#fff'], plush: ['#ffc5c8', '#fff8eb'], leather: ['#ffaf62', '#ffebaf'],
  denim: ['#7ebfff', '#ffe49a'], 'carbon-fiber': ['#8edbff', '#fff']
};

function wash({ light, id, add }, attrs, stops) {
  const gradient = add(light, 'radialGradient', { id, gradientUnits: 'userSpaceOnUse', ...attrs });
  for (const [offset, colour, opacity] of stops)
    add(gradient, 'stop', { offset, 'stop-color': colour, 'stop-opacity': opacity });
  add(light, 'rect', { x: -105, y: -105, width: 210, height: 210, fill: 'url(#' + id + ')' });
  return gradient;
}

function woodgrain(options) {
  const { space, role, part, r, ry, side, light, add, draw, ease, pulse, hex } = options;
  const { x, y, scale, c, s, transform } = space;
  // The outer knot remains exposed above the eyes. An off-crop knot starts a wash
  // at the nearest visible grain so even a narrow mouth gets the full movement.
  const knots = part.knots[side] || part.knots[0];
  const [kx, ky] = (role === 'background' ? knots[1] : knots[0]) || [4, -5];
  const dx = kx - x, dy = ky - y;
  const distance = Math.hypot((dx * c - dy * s) / r, (dx * s + dy * c) / ry) * scale;
  const ox = x + dx / Math.max(1, distance / .82), oy = y + dy / Math.max(1, distance / .82);
  const reach = Math.max(r, ry) / scale;
  const stain = wash(options, { cx: 0, cy: 0, r: 1 },
    [[0, hex, 0], [.65, hex, 0], [.85, hex, .8], [1, hex, .99]]);
  const origin = `${transform} translate(${ox} ${oy})`;
  const rings = add(light, 'g', { transform: origin, fill: 'none', stroke: part.ink });
  for (let i = 0; i < 4; i++) {
    const ring = add(rings, 'path', {
      d: 'M0 -1.72C.63 -1.45 1.15 -.46 .91 .48S.45 1.89 -.08 1.72S-1.01 .53 -.93 -.28S-.53 -1.56 0 -1.72Z',
      'stroke-width': r < 32 ? 2 : 1.35, 'vector-effect': 'non-scaling-stroke'
    });
    const start = .03 + i * .086;
    draw.push(t => {
      ring.setAttribute('transform', 'scale(' + (reach * 1.75 * ease(start, start + .55, t)) + ')');
      ring.setAttribute('opacity', .75 * pulse(t, start, start + .16, start + .48));
    });
  }
  draw.push(t => {
    const radius = reach * (.01 + 2.6 * ease(.02, .68, t));
    stain.setAttribute('gradientTransform', `${origin} scale(${radius} ${radius * 1.72})`);
  });
}

function velvet(options) {
  const { light, r, side, angle, add, draw, ease, pulse } = options;
  const roll = makeRng(93 + side);
  const nap = wash(options, { cx: 0, cy: 0, r: 100, fx: 36, fy: -4 },
    [[0, '#fff6e8', .42], [.5, '#ffdadd', .31], [.72, '#ffccd9', .2],
      [.83, '#45112f', .18], [1, '#24051e', 0]]);
  const brush = add(light, 'g', { transform: `rotate(${angle - 56})`, 'stroke-linecap': 'round' });
  // Short fibres lean the other way in the wake of the brush.
  for (let i = 0; i < 18; i++) {
    const x = -107 + 12.5 * i;
    const row = add(brush, 'g');
    for (let j = 0; j < 2; j++) {
      let d = '';
      for (let k = 0; k < (r < 32 ? 20 : 62); k++) {
        const px = Math.round(roll() * 12 - 6), py = Math.round((roll() + roll() - 1) * 95);
        d += `M${px} ${py}l${Math.round(2 + roll() * 5)} ${Math.round(roll() * 4 - 3)}`;
      }
      add(row, 'path', { d, stroke: j ? '#fff2eb' : '#2d0a25', opacity: j ? .33 : .26, 'stroke-width': r < 32 ? 3.4 : .85 });
    }
    const peak = .15 + .025 * i;
    draw.push(t => {
      const flip = 2 * ease(peak - .049, peak + .039, t) - 1;
      row.setAttribute('transform', `translate(${x} ${-21 * Math.cos(x * .021)}) scale(${flip} 1)`);
      row.setAttribute('opacity', pulse(t, peak - .12, peak, peak + .28));
    });
  }
  draw.push(t => {
    const u = ease(.02, .82, t);
    nap.setAttribute('gradientTransform', `rotate(${angle - 56}) translate(${310 * u - 159} ${-18 * Math.sin(u * Math.PI)}) scale(.98 .77)`);
  });
}

function satin(options) {
  const { angle, draw, ease } = options;
  const fold = wash(options, { cx: -171, cy: 0, r: 256, fx: -199, fy: -55 },
    [[0, '#27142f', 0], [.27, '#27142f', 0], [.44, '#200b33', .54],
      [.56, '#e6cdff', .14], [.68, '#fff0f9', .74], [.72, '#fffdf3', .96],
      [.78, '#f3edff', .47], [.88, '#34153d', .35], [1, '#1f102a', 0]]);
  draw.push(t => {
    const u = ease(.015, .81, t), wave = Math.sin(Math.PI * u);
    fold.setAttribute('gradientTransform', `rotate(${angle - 31 + 26 * u}) translate(${400 * u - 200} ${40 * wave}) scale(${.75 + .38 * wave} ${1.57 - .72 * wave})`);
  });
}

function plush(options) {
  const { part, light, space, add, draw, hex, pulse } = options;
  const pile = add(light, 'g');
  add(pile, 'rect', { x: -110, y: -110, width: 220, height: 220, fill: hex });
  const tufts = add(pile, 'g');
  // Extend the repeat past the crop so compression never exposes a bare corner.
  add(tufts, 'rect', { x: -480, y: -480, width: 1320, height: 1320,
    fill: 'url(#' + part.tufts + ')', transform: space.transform });
  const shadow = wash({ ...options, light: pile }, { cx: 0, cy: 0, r: 100 },
    [[0, '#291020', .53], [.63, '#291020', .32], [.84, '#ffe3d7', .16], [1, '#ffe3d7', 0]]);
  draw.push(t => {
    const press = pulse(t, .035, .26, .43), rebound = pulse(t, .27, .44, .61);
    const squash = press - .56 * rebound + .13 * pulse(t, .47, .56, .68);
    tufts.setAttribute('transform', `translate(0 ${18 * squash}) scale(${1 + .17 * squash} ${1 - .37 * squash})`);
    shadow.setAttribute('gradientTransform', `translate(0 -15) scale(${1.45 - .35 * press} ${.83 - .23 * press})`);
    pile.setAttribute('opacity', .96 * pulse(t, .02, .25, .7));
  });
}

function releaseFibres(field, cx, cy, r, ry, side, add, draw, ease, pulse) {
  const roll = makeRng(277 + side);
  const count = r > 100 ? 24 : 10;
  for (let i = 0; i < count; i++) {
    const angle = (i + roll()) * Math.PI * 2 / count;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const curl = add(field, 'path', { d: 'M-4 1Q-1 -4 1 -1T5 0', fill: 'none',
      stroke: i % 3 ? '#fff7de' : '#ffb2be', 'stroke-width': 2, 'stroke-linecap': 'round' });
    const start = .29 + .1 * roll(), size = (.76 + roll() * .95) * (r < 32 ? .79 : 1);
    draw.push(t => {
      const local = t - side * .055;
      const u = ease(start, start + .43, local), flight = (r > 100 ? 44 : 28) * u;
      const x = cx + dx * (.79 * r + flight), y = cy + dy * (.79 * ry + flight) - 14 * Math.sin(u * Math.PI);
      curl.setAttribute('transform', `translate(${x} ${y}) rotate(${i * 47 + 156 * u}) scale(${size})`);
      curl.setAttribute('opacity', pulse(local, start, start + .13, start + .44));
    });
  }
}

// The existing inset clip keeps the moving thread on the seam, even around eyelids.
function sew(part, frames, ease) {
  part.stitches.forEach((seam, row) => {
    const band = seam.cloneNode(false);
    part.surface.append(band);
    Array.from(seam.children).forEach((stitch, i) => {
      const backing = stitch.cloneNode(false), tip = stitch.cloneNode(false);
      for (const node of [backing, tip]) node.setAttribute('pathLength', 1);
      backing.setAttribute('stroke', part.key === 'denim' ? '#142644' : '#351c10');
      backing.setAttribute('stroke-dasharray', '1 1');
      tip.setAttribute('stroke', '#fff4b8');
      tip.setAttribute('stroke-dasharray', '.063 1');
      band.append(stitch.cloneNode(false), backing, tip);
      const start = (part.key === 'denim' ? .32 : .16) + row * .067 + (i % 2) * .042;
      frames.push(time => {
        const t = time - part.offset;
        const u = ease(start, part.key === 'denim' ? .73 + row * .06 : .69, t);
        backing.setAttribute('stroke-dashoffset', -u);
        tip.setAttribute('stroke-dashoffset', -.94 * u);
        tip.setAttribute('opacity', u > 0 && u < 1 ? 1 : 0);
      });
    });
    frames.push(time => band.setAttribute('opacity', 1 - ease(.73, .87, time - part.offset)));
  });
}

function leather(options) {
  const { role, side, light, add, draw, pulse } = options;
  const hollow = add(light, 'g');
  const dent = wash({ ...options, light: hollow }, { cx: 0, cy: 0, r: 100, fx: -23, fy: -49 },
    [[0, '#1e0903', .64], [.25, '#2b100a', .49], [.55, '#3d1000', .17],
      [.72, '#ffbd75', .32], [.91, '#ffecab', .09], [1, '#fff', 0]]);
  const x = side ? 46 : -46, y = role === 'background' ? 36 : -38;
  draw.push(t => {
    const press = pulse(t, .03, .24, .47), rebound = pulse(t, .33, .46, .67);
    const size = .12 + (role === 'background' ? .49 : .72) * press + .25 * rebound;
    hollow.setAttribute('opacity', press + .36 * rebound);
    dent.setAttribute('gradientTransform', `translate(${x} ${y}) scale(${size} ${.86 * size})`);
  });
}

function denim({ space, r, ry, light, hex, draw, add, ease }) {
  const cover = add(light, 'rect', { x: -105, y: -105, width: 210, height: 210, fill: '#0f203f' });
  const loom = add(light, 'g', { transform: space.transform });
  const span = Math.hypot(r, ry) / space.scale;
  const pitch = r < 32 ? 24 : 12;
  const centre = Math.round((space.x + space.y) / pitch);
  const n = Math.ceil(span * Math.SQRT2 / pitch);
  // Expose the pale weft through the gaps between the darker diagonal ribs.
  let crossings = '';
  for (let x = -span; x < span; x += pitch / 4) crossings += `M${x} ${-span}v${2 * span}`;
  const weft = add(loom, 'path', { d: crossings, stroke: '#b7d7fd', 'stroke-width': pitch * .088, opacity: .63,
    transform: `translate(${space.x} ${space.y})`, 'stroke-dasharray': `${span * 2} ${span * 2}` });
  draw.push(t => weft.setAttribute('stroke-dashoffset', span * 2 * (1 - ease(.025, .29, t))));
  const warp = add(loom, 'g', { transform: `translate(${space.x} ${space.y}) rotate(-45)` });
  for (let i = -n; i <= n; i++) {
    const y = ((centre + i) * pitch - space.x - space.y) / Math.SQRT2;
    const thread = add(warp, 'g', { fill: 'none', 'stroke-linecap': 'round' });
    const width = pitch / Math.SQRT2;
    const d = `M${-span} ${y}h${2 * span}`;
    add(thread, 'path', { d, stroke: hex, 'stroke-width': width * .79 });
    add(thread, 'path', { d, stroke: '#d5ebff', 'stroke-width': width * .19, opacity: .6 });
    add(thread, 'path', { d, stroke: '#fff', 'stroke-width': width * .41, 'stroke-dasharray': '1 6', opacity: .48 });
    const start = .025 + .18 * (i + n) / (2 * n);
    draw.push(t => {
      const remaining = 1 - ease(start, start + .29, t);
      thread.setAttribute('transform', 'translate(' + (remaining * span * (i % 2 ? -2.2 : 2.2)) + ' 0)');
    });
  }
  draw.push(t => {
    cover.setAttribute('opacity', .9 * (1 - ease(.23, .5, t)));
    loom.setAttribute('opacity', 1 - ease(.35, .58, t));
  });
}

function carbon({ space, light, r, ry, draw, add, ease, id }) {
  const bed = add(light, 'rect', { x: -110, y: -110, width: 220, height: 220, fill: '#06101e' });
  const weave = add(light, 'g', { transform: space.transform });
  const data = getCarbonData();
  const span = Math.hypot(r, ry) / space.scale;
  for (const vertical of [false, true]) {
    const key = id + (vertical ? '-warp' : '-weft');
    const pattern = add(light, 'pattern', { id: key, patternUnits: 'userSpaceOnUse', width: 36, height: 36 });
    add(pattern, 'path', { d: vertical ? data.boxVert : data.boxHoriz, fill: vertical ? '#0b1b31' : '#45617b' });
    add(pattern, 'path', { d: vertical ? data.vWhite : data.hWhite, stroke: '#c0e8ff', 'stroke-width': 1.35, opacity: .64 });
    add(pattern, 'path', { d: vertical ? data.vBlack : data.hBlack, stroke: '#000', opacity: .6 });
    const cloth = add(weave, 'rect', { x: space.x - span, y: space.y - span, width: 2 * span, height: 2 * span, fill: 'url(#' + key + ')' });
    draw.push(t => {
      const delta = span * 2 * (1 - (vertical ? ease(.09, .47, t) : ease(.01, .38, t)));
      cloth.setAttribute('transform', vertical ? `translate(0 ${delta})` : `translate(${-delta} 0)`);
    });
  }
  const shine = add(light, 'linearGradient', { id });
  for (const [offset, opacity] of [[0, 0], [.48, .22], [.64, .91], [.72, .68], [1, 0]])
    add(shine, 'stop', { offset, 'stop-color': '#e1fcff', 'stop-opacity': opacity });
  const beam = add(light, 'rect', { x: -51, y: -150, width: 102, height: 300, fill: 'url(#' + id + ')' });
  draw.push(t => {
    const alpha = 1 - ease(.41, .65, t);
    bed.setAttribute('opacity', alpha);
    weave.setAttribute('opacity', alpha);
    beam.setAttribute('transform', `rotate(24) translate(${310 * ease(.38, .78, t) - 155} 0)`);
  });
}

const painters = { woodgrain, velvet, satin, plush, leather, denim, 'carbon-fiber': carbon };
function drawTactile(options) {
  painters[options.part.key](options);
}

module.exports = { tactileColours, drawTactile, releaseFibres, sew };
