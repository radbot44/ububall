/* Short, one-shot material reveals. The Mint and Effects workbench supply the clock. */
'use strict';
const { roles, getAttr, getFrostedData, getCrystallineData } = require('./generators.js');
const { stoneColours, drawStone } = require('./reveal-stone.js');
const { tactileColours, drawTactile, releaseFibres, sew } = require('./reveal-tactile.js');
const { specialColours, drawSpecial, splash, popBubbles } = require('./reveal-special.js');

const colours = {
  ...stoneColours,
  ...tactileColours,
  ...specialColours,
  kintsugi: ['#ffb52e', '#fffdc4'], starfield: ['#819aff', '#f2fcff'],
  lava: ['#ff4510', '#fff197'], circuitry: ['#00e7a5', '#d1fff7'], frosted: ['#96e6ff', '#fff'],
  metallic: ['#bde3ff', '#fff'], glossy: ['#ffeded', '#fff'], iridescent: ['#92ffee', '#fff'],
  holographic: ['#bcb1ff', '#fff'], pearlescent: ['#ffceb0', '#fffbea'],
  opalescent: ['#b3fff4', '#fff'], lacquered: ['#ffb8a3', '#fff'], damascus: ['#9acfff', '#fff'],
  'hammered-metal': ['#ffc164', '#fff6cd'], crystalline: ['#ae97ff', '#fffcff']
};
// A single moving light source per surface. Stops are shared by both eyes.
const reflections = {
  metallic: [[0, '#081b34', 0], [.25, '#081b34', .65], [.42, '#acd5ff', .56],
    [.52, '#fff'], [.6, '#fff'], [.64, '#d4f3ff', .86], [.67, '#18365b', .76], [1, '#102440', 0]],
  glossy: [[0, '#fff'], [.45, '#fff', .97], [.63, '#fff8f7', .82], [.76, '#ffeff2', .38], [1, '#fff', 0]],
  iridescent: [[0, '#6b56ff', 0], [.21, '#8660ff', .7], [.4, '#ff70e4', .88],
    [.53, '#ffbd87', .86], [.61, '#ffffc6', .9], [.7, '#6affc8', .89], [.82, '#37d7ff', .78],
    [.91, '#7962ff', .72], [1, '#ae74ff', 0]],
  holographic: [[0, '#aa27ff', 0], [.15, '#8c3bff'], [.29, '#248dff'], [.41, '#00fff3'],
    [.5, '#fff'], [.59, '#80ff7b'], [.74, '#ffed54'], [.88, '#ff4097'], [1, '#ff1e89', 0]],
  pearlescent: [[0, '#fff'], [.33, '#fff8d5', .94], [.52, '#ffb195', .74], [.69, '#a676bf', .6],
    [.82, '#515393', .58], [1, '#bcfbff', 0]],
  lacquered: [[0, '#2f0418', 0], [.38, '#24000b', .65], [.41, '#fff'], [.66, '#fff'],
    [.68, '#ffe1ca', .58], [1, '#fff', 0]],
  damascus: [[0, '#2b84ff', 0], [.22, '#3296ff'], [.45, '#8dffff'], [.63, '#fff'], [.78, '#fff'], [1, '#b9dfff', 0]],
  'hammered-metal': [[0, '#ffd962', 0], [.58, '#ffcb54', .1], [.76, '#fffbbd'], [.87, '#fff'], [1, '#ff9216', 0]]
};
const ease = (a, b, t) => {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const pulse = (t, start, peak, end) => ease(start, peak, t) * (1 - ease(peak, end, t));
const star = 'M0 -1L.16 -.19L.8 0L.16 .19L0 1L-.16 .19L-.8 0L-.16 -.19Z';

function createMaterialReveal(model, svgNode) {
  const parts = new Map(), textures = [];
  for (const role of roles) {
    const key = model.attributes[role].texture;
    if (!colours[key]) continue;
    if (!textures.includes(key)) textures.push(key);
    const painter = stoneColours[key] ? drawStone : tactileColours[key] ? drawTactile : specialColours[key] ? drawSpecial : null;
    const part = { key, painter, paths: [], samples: [], offset: textures.indexOf(key) * .16 };
    if (key === 'leather' || key === 'denim') part.stitches = [];
    parts.set(role, part);
  }
  if (!parts.size) return null;

  const frames = [], temporary = [];
  const duration = .92 + .16 * (textures.length - 1);
  function add(parent, tag, attrs) {
    const node = svgNode(tag, attrs);
    parent.append(node);
    return node;
  }
  function overlay(parent, attrs = {}) {
    const node = add(parent, 'g', { 'pointer-events': 'none', 'aria-hidden': 'true', ...attrs });
    temporary.push(node);
    return node;
  }
  function frame(time, preparing = false) {
    if (time >= duration) {
      for (const el of temporary) el.remove();
      temporary.length = frames.length = 0;
      return false;
    }
    for (const draw of frames) draw(time, preparing);
    return true;
  }

  // Work in the stroke's own coordinate space. A narrow hot front leads a wider trail.
  function illuminate(part, parent, path, index) {
    const { key } = part, [colour, white] = colours[key];
    const wire = key === 'circuitry', ice = key === 'frosted', gold = key === 'kintsugi';
    const width = +getAttr(path, 'stroke-width');
    const spacing = wire ? 63 : ice ? 32 : gold ? 98 : 110;
    function stroke(paint, size) {
      const line = path.cloneNode(false);
      for (const [k, v] of Object.entries({ stroke: paint, 'stroke-width': size,
        'stroke-opacity': 1, 'stroke-linecap': 'round', opacity: 1, fill: 'none' })) line.setAttribute(k, v);
      parent.append(line);
      return line;
    }
    if (wire && getAttr(path, 'fill') !== 'none') {
      const pad = stroke(colour, width * 2.7);
      pad.setAttribute('fill', white);
      frames.push(time => {
        const t = time - part.offset;
        pad.setAttribute('opacity', pulse(t, .21, .32, .45) + pulse(t, .48, .6, .78));
      });
      return;
    }
    const base = ice ? null : stroke(gold ? '#261710' : key === 'lava' ? '#3c110e' : '#102934', width * 1.14);
    const trail = stroke(colour, width * (key === 'lava' ? 5 : wire ? 2.5 : ice ? 1.2 : 1.55));
    const head = stroke(white, Math.max(1.2, width * (wire ? 1.22 : .8)));
    if (wire) {
      trail.setAttribute('stroke-dasharray', '18 45');
      head.setAttribute('stroke-dasharray', '6 57');
    } else head.setAttribute('stroke-dasharray', spacing * .18 + ' ' + spacing * .82);
    frames.push(time => {
      const t = time - part.offset, progress = ease(.085, ice ? .64 : .59, t);
      base?.setAttribute('opacity', 1 - ease(.14, .54, t));
      trail.setAttribute('opacity', .74 * pulse(t, .08, .34, .84));
      head.setAttribute('opacity', pulse(t, .13, .36, .78));
      if (wire) {
        const pos = (t * 193 + index * 11) % spacing;
        trail.setAttribute('stroke-dashoffset', 18 - pos);
        head.setAttribute('stroke-dashoffset', 6 - pos);
      } else {
        const length = progress * spacing;
        trail.setAttribute('stroke-dasharray', length + ' ' + (spacing - length));
        head.setAttribute('stroke-dashoffset', spacing * .18 - length);
      }
    });
  }

  function layer(role, shapes, clipId, face) {
    const part = parts.get(role);
    const field = overlay(face, { 'clip-path': 'url(#' + clipId + ')' });
    // These passes conceal part of the finished texture from the first frame.
    if (part) {
      part.cover = !!stoneColours[part.key] || ['woodgrain', 'denim', 'carbon-fiber', 'crackle', 'mosaic', 'bubbled'].includes(part.key);
      part.surface = part.cover ? add(field, 'g') : field;
    }
    const shade = add(field, 'rect', { width: 360, height: 360, fill: '#050a1a' });
    frames.push(t => shade.setAttribute('opacity', part
      ? .65 * (1 - ease(part.offset, part.offset + .27, t))
      : .74 * (1 - ease(.26, duration - .07, t))));
    if (!part) return;
    part.centres = shapes.map(shape => role === 'mouth'
      ? [model.mouth.x, model.mouth.y, model.mouth.width / 2]
      : ['cx', 'cy', 'r'].map(attr => +getAttr(shape, attr)));
    part.paths.forEach((line, i) => illuminate(part, overlay(line.parentNode), line, i));
  }

  function paint(defs, id, stops, linear = false) {
    const gradient = add(defs, linear ? 'linearGradient' : 'radialGradient', { id });
    temporary.push(gradient);
    for (const [at, colour, alpha = 1] of stops)
      add(gradient, 'stop', { offset: at, 'stop-color': colour, 'stop-opacity': alpha });
    return 'url(#' + id + ')';
  }

  // Map the real texture into the 100-unit disc, reversing the mouth's unequal scaling.
  function textureSpace(part, side, angle, r, ry) {
    const radians = angle * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
    const [cx, cy] = part.centres[side], dx = cx - 180, dy = cy - 180;
    const { x, y, scale } = part.samples[side] || { x: 180 + c * dx + s * dy, y: 180 - s * dx + c * dy, scale: 1 };
    return {
      transform: `scale(${100 / r} ${100 / ry}) rotate(${angle}) scale(${scale}) translate(${-x} ${-y})`,
      x, y, scale, c, s
    };
  }

  function facets(light, space, r, ry, side, draw) {
    const { x, y, scale, c, s, transform } = space;
    const planes = add(light, 'g', { transform, stroke: '#ebfaff', 'stroke-width': 1.3 });
    let best = Infinity, last;
    for (const facet of getCrystallineData().facets) {
      if (!facet.inUbu) continue;
      const dx = (facet.cx - x) * scale, dy = (facet.cy - y) * scale;
      const u = (dx * c - dy * s) / r, v = (dx * s + dy * c) / ry;
      if (Math.abs(u) > 1 + 64 * scale / r || Math.abs(v) > 1 + 64 * scale / ry) continue;
      const face = add(planes, 'polygon', { points: facet.ptsStr, fill: facet.light > .56 ? '#fff' : '#84eaff' });
      const peak = Math.max(.13, Math.min(.57, .32 + .17 * u + .09 * v + .12 * (facet.light - .5)));
      const distance = Math.hypot(u - (side ? -.54 : .54), v + .61);
      if (distance < best) {
        best = distance;
        last = face;
      }
      draw.push(t => face.setAttribute('opacity', face === last
        ? pulse(t, .45, .61, .82) : (.5 + .43 * facet.light) * pulse(t, peak - .1, peak, peak + .2)));
    }
  }

  function animateSurface(part, role, defs, id) {
    const { key, surface, centres, offset, painter } = part;
    const linear = ['metallic', 'holographic', 'lacquered', 'damascus'].includes(key);
    const fill = reflections[key] && paint(defs, id, reflections[key], linear);
    const opals = key === 'opalescent' && ['#36ffb2', '#ff64be', '#ffb828', '#33eaff', '#9860ff'].map((colour, i) =>
      paint(defs, id + i, [[0, '#fffde0'], [.24, colour], [.56, colour, .78], [1, colour, 0]]));
    const bounds = { x: -105, y: -105, width: 210, height: 210 };
    if (part.detailId) {
      // Lift the faint white texture paint into a mask, keeping the dark recesses clear.
      const filter = add(defs, 'filter', { id: id + '-lift', filterUnits: 'userSpaceOnUse', ...bounds });
      temporary.push(filter);
      const gain = key === 'damascus' ? 2.5 : 5;
      add(filter, 'feColorMatrix', { values: `1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 ${gain} 0` });
    }
    // The face clip is the union of the eyes. Keep each reflection on its own disc.
    if (centres.length > 1) {
      const clip = add(defs, 'clipPath', { id: id + '-disc' });
      temporary.push(clip);
      add(clip, 'circle', { r: 100 });
    }
    centres.forEach(([x, y, r], side) => {
      const ry = role === 'mouth' ? model.mouth.height / 2 : r;
      const disc = add(surface, 'g', {
        transform: `translate(${x} ${y}) scale(${r / 100} ${ry / 100})`
      });
      if (centres.length > 1) disc.setAttribute('clip-path', 'url(#' + id + '-disc)');
      const baseAngle = model.attributes[role].angle || 0;
      const angle = baseAngle + side * (key === 'pearlescent' ? 32 : 12);
      const space = (part.detailId || key === 'crystalline' || painter) && textureSpace(part, side, baseAngle, r, ry);
      const light = add(disc, 'g', { transform: 'rotate(' + (space ? 0 : angle) + ')' });
      const draw = [];
      if (painter) {
        painter({ part, role, space, r, ry, side, angle, light, draw, id: id + '-' + side,
          hex: model.attributes[role].hex, add, ease, pulse, star });
      } else if (key === 'opalescent') {
        const count = role === 'background' ? 12 : 6;
        for (let i = 0; i < count; i++) {
          const a = i * 2.4 + side * 1.7, radius = i === 0 ? 16 : 52 + 27 * Math.abs(Math.sin(i * 5));
          const patch = add(light, 'g', { transform: `translate(${Math.cos(a) * radius} ${Math.sin(a) * radius}) rotate(${i * 47})` });
          const fire = add(patch, 'ellipse', { rx: 53, ry: 35, fill: opals[(i + 2 * side) % opals.length] });
          const peak = .2 + i * .43 / count;
          draw.push(t => {
            const strength = pulse(t, peak - .13, peak, peak + .26);
            fire.setAttribute('opacity', strength);
            fire.setAttribute('transform', 'scale(' + (.25 + .81 * strength) + ')');
          });
        }
      } else if (key === 'lacquered') {
        for (const index of [0, 1]) {
          const strip = add(light, 'rect', { x: -24, y: -150, width: 48, height: 300, fill });
          draw.push(t => {
            const u = ease(.05 + index * .18, .47 + index * .18, t);
            strip.setAttribute('transform', `translate(${292 * u - 146} 0) scale(${index ? .63 : 1} 1)`);
          });
        }
      } else if (key === 'crystalline') {
        facets(light, space, r, ry, side, draw);
      } else if (part.detailId) {
        // Luminance picks out only the polished layers or the lit lips of the dents.
        const maskId = id + '-detail-' + side;
        const mask = add(defs, 'mask', { id: maskId, maskUnits: 'userSpaceOnUse', ...bounds });
        temporary.push(mask);
        const sample = add(mask, 'g', { filter: 'url(#' + id + '-lift)' });
        add(sample, 'use', { href: '#' + part.detailId, transform: space.transform });
        const highlights = add(light, 'g', { mask: 'url(#' + maskId + ')' });
        if (key === 'damascus') {
          const bands = add(highlights, 'g', { fill });
          for (const x of [-136, -68, 0]) add(bands, 'rect', { x, y: -150, width: 62, height: 300 });
          draw.push(t => bands.setAttribute('transform', `rotate(${angle + 70}) translate(${-178 + 440 * ease(.03, .74, t)} 0)`));
        } else {
          const wave = add(highlights, 'circle', { fill });
          const ring = add(light, 'circle', { fill: 'none', stroke: '#fff8c7', 'stroke-width': r < 32 ? 6 : 2 });
          draw.push(t => {
            const radius = 152 * (1 - (1 - ease(.11, .86, t)) ** 2);
            wave.setAttribute('r', radius);
            ring.setAttribute('r', radius * .81);
            ring.setAttribute('opacity', .87 * pulse(t, .1, .19, .65));
          });
        }
      } else if (key === 'metallic') {
        const sweep = add(light, 'g');
        add(sweep, 'rect', { x: -58, y: -150, width: 116, height: 300, fill });
        add(sweep, 'path', { fill: '#fff', opacity: .7, d:
          'M-26 -78l32 -.7 29 .7 -29 .7ZM-14 -75l21 -.4 17 .4 -17 .4ZM-15 -42l22 -.5 23 .5 -23 .5Z' +
          'M-21 8l29 -.6 34 .6 -34 .6ZM-39 63l47 -.8 31 .8 -31 .8ZM-10 67l17 -.5 20 .5 -20 .5Z' });
        add(sweep, 'path', { d: star, fill: '#fff', transform: 'translate(10 -78) scale(16 8)' });
        draw.push(t => sweep.setAttribute('transform', 'translate(' + (328 * ease(.04, .73, t) - 164) + ' 0)'));
      } else if (key === 'glossy') {
        const box = add(light, 'g', { fill });
        add(box, 'ellipse', { rx: 66, ry: 29 });
        add(box, 'ellipse', { cx: 71, cy: 2, rx: 10, ry: 17, opacity: .84 });
        draw.push(t => {
          const tilt = 2 * ease(.02, .82, t) - 1;
          box.setAttribute('transform', `translate(${135 * tilt} ${-68 + 52 * tilt * tilt}) rotate(${tilt * 66})`);
        });
      } else if (key === 'iridescent') {
        const oil = add(light, 'circle', { r: 100, fill });
        draw.push(t => {
          const u = ease(.04, .84, t);
          oil.setAttribute('transform', `translate(-126 ${-55 + u * 120}) skewX(${-32 + 62 * u}) scale(${.4 + u * 3.7} ${.55 + u * 2.6})`);
        });
      } else if (key === 'holographic') {
        const beam = add(light, 'g', { fill });
        add(beam, 'rect', { x: -22, y: -150, width: 44, height: 300 });
        for (const dir of [-1, 1]) {
          const split = add(beam, 'rect', { y: -150, width: 13, height: 300 });
          draw.push(t => {
            const spread = pulse(t, .19, .45, .72);
            split.setAttribute('x', dir * (11 + spread * 40) - 6.5);
            split.setAttribute('opacity', spread);
          });
        }
        draw.push(t => beam.setAttribute('transform', 'translate(' + (300 * ease(.02, .79, t) - 150) + ' 0)'));
      } else if (key === 'pearlescent') {
        const bloom = add(light, 'circle', { r: 130, fill });
        const arc = add(light, 'g');
        add(arc, 'path', { d: 'M95 -14A96 96 0 0 1 -23 93Q57 69 95 -14Z', fill: '#baffff', opacity: .52 });
        add(arc, 'path', { d: 'M95 -14A96 96 0 0 1 -23 93Q65 77 95 -14Z', fill: '#fffce6' });
        draw.push(t => {
          bloom.setAttribute('opacity', pulse(t, .04, .29, .69));
          bloom.setAttribute('transform', 'scale(' + (.48 + ease(.04, .58, t)) + ')');
          arc.setAttribute('transform', 'rotate(' + (-(255 + side * 50) * (1 - ease(.19, .69, t))) + ')');
          arc.setAttribute('opacity', pulse(t, .16, .46, .85));
        });
      }
      frames.push(time => {
        const t = time - offset - side * .055;
        const a = part.cover ? 1 : ease(.025, .17, t);
        light.setAttribute('opacity', a * (1 - ease(.62, .85, t)));
        if (a && t < .85) for (const fn of draw) fn(Math.max(0, t));
      });
    });
    if (part.stitches) sew(part, frames, ease);
  }

  function finish(svg, defs, prefix) {
    const sky = overlay(svg);
    for (const [role, part] of parts) {
      const { key, offset, centres } = part, [colour, white] = colours[key];
      const id = prefix + '-burst-' + role;
      const gradient = add(defs, 'radialGradient', { id });
      temporary.push(gradient);
      for (const [at, alpha] of [[0, .95], [.28, .48], [1, 0]])
        add(gradient, 'stop', { offset: at, 'stop-color': colour, 'stop-opacity': alpha });
      const glow = 'url(#' + id + ')';
      const field = add(sky, 'g', { fill: white });
      const body = role === 'background', mouth = role === 'mouth';
      const frost = key === 'frosted', stars = key === 'starfield', lava = key === 'lava';
      const wire = key === 'circuitry';
      const onSurface = !!reflections[key] || !!part.painter || key === 'opalescent' || key === 'crystalline';
      const glint = key === 'damascus' || key === 'hammered-metal' || key === 'crystalline';
      if (onSurface) animateSurface(part, role, defs, prefix + '-light-' + role);
      const draw = [];
      const early = glint || key === 'plush' || key === 'liquid' || key === 'bubbled';
      frames.push((time, preparing) => {
        // These bursts show their original geometry from 30 to 60 ms, before their
        // first particle update. Sampling them ahead would overwrite that first pose.
        if (preparing && early) return;
        const t = time - offset;
        field.setAttribute('opacity', early
          ? ease(.03, .11, t) * (1 - ease(.76, .91, t)) : pulse(t, .06, .24, .91));
        if (t > .06 && t < .91) for (const fn of draw) fn(t);
      });

      centres.forEach(([cx, cy, r], side) => {
        const size = body ? 15 : r < 32 ? 9 : 11;
        const halo = add(field, 'circle', { cx, cy, r: r * 1.65, fill: glow });
        const intensity = onSurface ? (r < 32 ? .38 : .12) : (body ? .32 : .63);
        draw.push(t => halo.setAttribute('opacity', intensity * pulse(t, .08, .38, .72)));
        if (key === 'plush') releaseFibres(field, cx, cy, r, mouth ? model.mouth.height / 2 : r, side, add, draw, ease, pulse);
        if (key === 'liquid' || key === 'bubbled') {
          const emit = key === 'liquid' ? splash : popBubbles;
          emit({ field, part, cx, cy, r, ry: mouth ? model.mouth.height / 2 : r, side, role, add, draw, ease, pulse });
        }
        if (glint) {
          const hit = key === 'hammered-metal', steel = key === 'damascus';
          const x = cx + (hit ? 0 : r * (side ? -.54 : .54));
          const y = cy - (hit ? 0 : .61 * (mouth ? model.mouth.height / 2 : r));
          const flash = add(field, 'g');
          add(flash, 'circle', { r: 2.8, fill: glow });
          add(flash, 'path', { d: star, transform: steel ? 'scale(2.6 .92)' : 'scale(1.25)' });
          const peak = hit ? .18 : .61;
          draw.push(t => {
            const strength = pulse(t - side * .055, peak - .095, peak, peak + .22);
            flash.setAttribute('opacity', strength);
            flash.setAttribute('transform', `translate(${x} ${y}) rotate(${hit ? 35 : -12}) scale(${strength * (size + 4)})`);
          });
        }
        // Circuitry sparks at the real pads. Other finishes can shed particles past the clip.
        if (wire || onSurface) return;
        const count = body ? (lava ? 23 : 13) : mouth ? 6 : 5;
        for (let i = 0; i < count; i++) {
          const angle = 2 * Math.PI * (i + .21 * side + .29 * Math.sin(i * 13.7)) / count + .48;
          const dx = Math.cos(angle), dy = Math.sin(angle);
          const delay = .07 + ((i * 7 + side * 3) % 11) * .023;
          const radius = r * (body ? .79 + .15 * Math.cos(i * 2.1) : .87);
          const x = cx + dx * radius, y = cy + dy * (mouth ? model.mouth.height * .31 : radius);
          const spark = add(field, 'g');
          const scale = size * (.62 + .38 * Math.cos(i * 2.3));
          add(spark, 'circle', { r: scale * 2.25, fill: glow });
          if (lava) add(spark, 'ellipse', { rx: scale * .18, ry: scale * .41, fill: i % 2 ? '#ff992f' : white });
          else if (!frost) add(spark, 'path', { d: star, transform: 'scale(' + scale + ')' });
          else {
            const { crystal, tips } = getFrostedData(true);
            add(spark, 'path', { d: crystal + tips, fill: 'none', stroke: white, 'stroke-width': 1.35 });
            add(spark, 'ellipse', { rx: 46, ry: 23, fill: glow, opacity: .45 });
          }
          draw.push(t => {
            const u = ease(delay, delay + .57, t), outward = u * (body ? 36 : 23);
            const a = angle + u * 1.35;
            const px = stars ? cx + Math.cos(a) * (radius + outward) : x + dx * outward;
            const py = stars ? cy + Math.sin(a) * ((mouth ? 13 : radius) + outward)
              : y + (lava ? -u * (38 + 41 * Math.abs(dx)) : dy * outward - (frost ? u * 16 : 0));
            const light = pulse(t, delay, delay + .16, delay + .58);
            spark.setAttribute('opacity', light);
            spark.setAttribute('transform', 'translate(' + px + ' ' + py + ') rotate(' +
              (frost ? i * 23 + u * 45 : lava ? dx * 21 : 0) + ') scale(' +
              (frost ? .16 + u * (body ? 1.7 : 1.1) : .35 + .77 * light) + ')');
          });
        }
      });

      if (stars) {
        // One comet crosses both eyes, or skims the upper edge of a full disc.
        const [x, y, r] = centres[0], last = centres[centres.length - 1];
        const comet = add(field, 'g');
        add(comet, 'path', { d: 'M0 -2L-91 0L0 2Z', fill: '#b6dbff' });
        add(comet, 'circle', { r: 22, fill: glow });
        add(comet, 'path', { d: star, transform: 'scale(13)' });
        draw.push(t => {
          const u = ease(.23, .72, t);
          const px = x - r + (last[0] - x + 2 * r) * u;
          const py = y + (last[1] - y) * u - (body ? 96 : 0) - 34 * Math.sin(Math.PI * u);
          comet.setAttribute('transform', 'translate(' + px + ' ' + py + ') rotate(' + (u * 42 - 21) + ')');
          comet.setAttribute('opacity', pulse(t, .24, .44, .7));
        });
      }
    }
    frame(0);
  }

  return { textures, part: role => parts.get(role), layer, finish, frame };
}

module.exports = { createMaterialReveal };
