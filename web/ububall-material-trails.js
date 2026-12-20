/* Material wakes on the ice. Points belong to the presentation clock, never to match state. */
(function (root) {
  'use strict';

  const lifetime = .42, animationPeriod = .49;
  const brushScale = .9;
  const unit = n => Math.max(0, Math.min(1, n));
  // Stable per-sample variation keeps the shapes anchored to the ice as the tail fades.
  function noise(n) {
    const v = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    return (Math.imul(v ^ (v >>> 16), 0x45d9f3b) >>> 0) / 4294967296;
  }

  // Mix once per skater, leaving the brightest highlights and signature details intact.
  // A repeated finish gets one wake with equal contributions from its parts.
  function palette(key, attributes) {
    const parts = attributes.filter(attr => attr.texture === key && attr.hex);
    const rgb = [0, 0, 0];
    for (const part of parts) {
      const value = parseInt(part.hex.slice(1), 16);
      rgb[0] += (value >> 16) & 255;
      rgb[1] += (value >> 8) & 255;
      rgb[2] += value & 255;
    }
    function tint(base, amount) {
      if (!parts.length) return base;
      return '#' + rgb.map((sum, i) => {
        const channel = parseInt(base.slice(1 + 2 * i, 3 + 2 * i), 16);
        return Math.round(channel + (sum / parts.length - channel) * amount).toString(16).padStart(2, '0');
      }).join('');
    }
    switch (key) {
      case 'lava': return { glow: tint('#ff420b', .32), crust: tint('#301627', .22), flow: tint('#ff4913', .21), ember: tint('#ff9626', .22) };
      case 'circuitry': return { board: tint('#072c36', .18), glow: tint('#00fbbb', .31), trace: tint('#24e9b3', .23), node: tint('#65ffd1', .21) };
      case 'liquid': return { deep: tint('#0657b5', .26), flow: tint('#13bbed', .28), edge: tint('#56eaff', .22), drop: tint('#3bcfff', .28) };
      case 'kintsugi': return { light: tint('#315271', .29), dark: tint('#1e3650', .22), shade: tint('#243c50', .25), glaze: tint('#41607f', .29) };
      case 'starfield': return { haze: tint('#4c2da0', .28), dust: tint('#462ee6', .24), cloud: tint('#845dff', .31), wisp: tint('#f655ed', .28) };
      case 'metallic': return { iron: tint('#526480', .25), steel: tint('#abc4de', .29), spark: tint('#e0efff', .21) };
      case 'glossy': return { shade: tint('#17385a', .31), glass: tint('#518ab1', .32), rim: tint('#aff5ff', .25) };
      case 'iridescent': {
        const stops = [0xff61a9, 0xffad52, 0xeaff65, 0x63ff9b, 0x41edff, 0x7291ff, 0xc475ff, 0xff61df];
        const spectrum = stops.flatMap((start, i) => {
          const end = stops[(i + 1) % stops.length];
          return Array.from({ length: 6 }, (_, j) => {
            const rgb = [16, 8, 0].map(shift => Math.round(((start >> shift & 255) * (6 - j) + (end >> shift & 255) * j) / 6));
            return tint('#' + rgb.map(c => c.toString(16).padStart(2, '0')).join(''), .2);
          });
        });
        return { spectrum };
      }
      case 'crystalline': return { shadow: tint('#345cdc', .22), face: tint('#67d4ff', .27), facet: tint('#a0efff', .21) };
      case 'pearlescent': return { shell: tint('#ffe1d5', .23), rose: tint('#e499bb', .29), sheen: tint('#bddbff', .24) };
      case 'marble': return { stone: tint('#f3ecdf', .21), cloud: tint('#adb8c3', .29), vein: tint('#44576a', .22) };
      case 'velvet': return { base: tint('#590f45', .3), pile: tint('#bd2872', .33), nap: tint('#ff8aad', .3) };
      case 'frosted': return { ice: tint('#4cafff', .23), rime: tint('#98eaff', .18) };
      case 'terrazzo': return {
        stone: tint('#e5c7ab', .31),
        chips: ['#ff795e', '#314366', '#fff5d8', '#45e1c4', '#ffbe4d', '#ac87f8'].map(hex => tint(hex, .16))
      };
      case 'crackle': return { glow: tint('#ff7028', .27), edge: tint('#ffbe4c', .22), tip: tint('#fff9b8', .13) };
      case 'holographic': return {
        film: tint('#51408f', .28),
        facets: ['#70faff', '#78acff', '#d385ff', '#ff7ec3', '#ffed92', '#79ffc7'].map(hex => tint(hex, .2))
      };
      case 'woodgrain': return { wood: tint('#e6a460', .18), grain: tint('#70341e', .14), sap: tint('#ffdb88', .17) };
      case 'plush': return { fluff: tint('#ffdfef', .28), tuft: tint('#ffacd9', .31), shade: tint('#a77ee1', .25) };
      case 'lacquered': return { ink: tint('#9c082c', .23), polish: tint('#ff344a', .26), edge: tint('#ff8963', .24) };
      case 'damascus': return { dark: tint('#243349', .19), steel: tint('#8199b2', .31), silver: tint('#dce8fc', .24) };
      case 'opalescent': return {
        mist: tint('#aea9fa', .28),
        fire: ['#72ffd5', '#ff87bf', '#7adfff', '#ffe398'].map(hex => tint(hex, .19))
      };
      case 'satin': return { back: tint('#81295d', .21), silk: tint('#fa67a0', .27), light: tint('#ffdad1', .2) };
      case 'leather': return { edge: tint('#582920', .16), hide: tint('#b56432', .22), thread: tint('#ffdfa0', .14) };
      case 'denim': return { warp: tint('#16469e', .17), weft: tint('#569cff', .19), fringe: tint('#c8e6ff', .19) };
      case 'carbon-fiber': return { resin: tint('#0d1721', .11), tow: tint('#506378', .23), sheen: tint('#bcdaed', .28) };
      case 'hammered-metal': return { steel: tint('#96a6ba', .27), dent: tint('#283547', .2), rim: tint('#ffe5ad', .19) };
      case 'granite': return { rock: tint('#7d7985', .28), mica: tint('#ffe4ca', .18), feldspar: tint('#c2bbc3', .24) };
      case 'sandstone': return { clay: tint('#b75a26', .18), sand: tint('#ffb550', .17), dust: tint('#ffe4a9', .16) };
      case 'obsidian': return { glass: tint('#0b0620', .08), facet: tint('#493688', .22), edge: tint('#d39aff', .22) };
      case 'bubbled': return { film: tint('#26c1ea', .33), rim: tint('#78fcff', .24), flash: tint('#ffaaff', .25) };
      case 'mosaic': return {
        grout: tint('#193455', .21),
        tiles: ['#12cdbf', '#ff7045', '#ffca32', '#418bff', '#f45186', '#78e292'].map(hex => tint(hex, .19))
      };
      case 'quartz': return { base: tint('#a459bc', .24), face: tint('#ffacdb', .24), point: tint('#ffe9fb', .16) };
    }
  }

  function create(keys, index, attributes = []) {
    const materials = keys.filter(key => Object.hasOwn(painters, key));
    if (!materials.length) return null;
    const colors = Object.fromEntries(materials.map(key => [key, palette(key, attributes)]));
    return { materials, colors, points: [], seed: (index + 1) * 911, hits: [] };
  }

  function reset(wake) {
    if (!wake) return;
    wake.points.length = wake.hits.length = 0;
  }

  function advance(wake, dt) {
    if (!wake) return;
    for (const p of wake.points) p.age += dt;
    while (wake.points.length && wake.points[0].age >= lifetime) wake.points.shift();
    for (const hit of wake.hits) hit.age += dt;
    while (wake.hits.length && wake.hits[0].age >= .32) wake.hits.shift();
  }

  function record(wake, b) {
    if (!wake || b.carded) return;
    const points = wake.points, last = points[points.length - 1];
    const speed = Math.hypot(b.vx, b.vy);
    if (speed < 25) return;
    if (last) {
      const d = Math.hypot(b.x - last.iceX, b.y - last.iceY);
      if (d < 9) return;
      if (d > 65) reset(wake);
    }
    const id = last ? last.id + 1 : wake.seed;
    const spin = Math.max(-1, Math.min(1, (b.omega || 0) / 10));
    points.push({
      // Sample in rink units. Counter-scale only the anchors so the brush
      // transform shrinks ribbons, strokes and particles around the same path.
      iceX: b.x, iceY: b.y, x: b.x / brushScale, y: b.y / brushScale,
      nx: -b.vy / speed, ny: b.vx / speed,
      width: Math.min(19, Math.max(10, b.radius * .48)) * (.56 + .44 * unit(speed / 450)),
      id, age: 0, spin, jitter: noise(id), power: .42 + .58 * unit(speed / 420)
    });
    if (points.length > 34) points.shift();
  }

  function impact(wake, x, y, angle, speed) {
    if (!wake || speed < 155 || wake.hits.some(h => h.age < .11)) return;
    wake.hits.push({ x: x / brushScale, y: y / brushScale, angle, power: unit(speed / 570), age: 0 });
  }

  // Use the same geometry for the batched WebGL scene and the canvas fallback.
  function canvasBrush(c) {
    c.lineCap = 'round';
    function soft(grad, color, core) {
      grad.addColorStop(0, color);
      grad.addColorStop(core, color);
      grad.addColorStop(core + (1 - core) * .25, color + 'd7');
      grad.addColorStop(core + (1 - core) * .75, color + '28');
      grad.addColorStop(1, color + '00');
      return grad;
    }
    return {
      strokePath(path) {
        const first = path[0], last = path.at(-1);
        const dx = last.x - first.x, dy = last.y - first.y;
        const length2 = dx * dx + dy * dy;
        const grad = c.createLinearGradient(first.x, first.y, last.x, last.y);
        let width = 0;
        c.beginPath();
        c.moveTo(first.x, first.y);
        for (const p of path) {
          const t = unit(((p.x - first.x) * dx + (p.y - first.y) * dy) / (length2 || 1));
          grad.addColorStop(t, p.color + Math.round(unit(p.alpha) * 255).toString(16).padStart(2, '0'));
          width += p.width;
          c.lineTo(p.x, p.y);
        }
        c.lineJoin = 'round';
        c.strokeStyle = length2 ? grad : first.color;
        const opacity = length2 ? 1 : first.alpha;
        // Feather the whole stroke, keeping one join for every bend.
        c.lineWidth = width / path.length * 1.35;
        c.globalAlpha = opacity * .28;
        c.stroke();
        c.lineWidth *= .52;
        c.globalAlpha = opacity * .86;
        c.stroke();
      },
      strokeLine(x, y, X, Y, color, width, alpha) {
        c.globalAlpha = alpha;
        const len = Math.hypot(X - x, Y - y) || 1;
        const dx = (Y - y) * width * .68 / len, dy = (x - X) * width * .68 / len;
        const grad = c.createLinearGradient(x - dx, y - dy, x + dx, y + dy);
        grad.addColorStop(0, color + '00');
        grad.addColorStop(.5, color);
        grad.addColorStop(1, color + '00');
        c.strokeStyle = grad; c.lineWidth = width * 1.36;
        c.beginPath(); c.moveTo(x, y); c.lineTo(X, Y); c.stroke();
      },
      fillCircle(x, y, r, color, alpha) {
        c.globalAlpha = alpha; c.fillStyle = soft(c.createRadialGradient(x, y, 0, x, y, r), color, .22);
        c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      },
      strokeArc(x, y, r, start, end, color, width, alpha) {
        c.globalAlpha = alpha; c.strokeStyle = color; c.lineWidth = width;
        c.beginPath(); c.arc(x, y, r, start, end); c.stroke();
      },
      fillTriangle(x, y, X, Y, u, v, color, alpha) {
        c.globalAlpha = alpha;
        const grad = c.createLinearGradient((x + X) / 2, (y + Y) / 2, u, v);
        grad.addColorStop(0, color);
        grad.addColorStop(1, color + '4d');
        c.fillStyle = grad;
        c.beginPath(); c.moveTo(x, y); c.lineTo(X, Y); c.lineTo(u, v); c.fill();
      },
      fillQuad(x, y, X, Y, u, v, U, V, color, alpha, endColor) {
        const grad = c.createLinearGradient((x + U) / 2, (y + V) / 2, (X + u) / 2, (Y + v) / 2);
        grad.addColorStop(0, color + '55');
        grad.addColorStop(.55, color);
        grad.addColorStop(1, endColor || color + '88');
        c.globalAlpha = alpha;
        c.fillStyle = grad;
        c.beginPath(); c.moveTo(x, y); c.lineTo(X, Y); c.lineTo(u, v); c.lineTo(U, V); c.fill();
      },
      band(x, y, X, Y, u, v, U, V, color, alpha, endColor, endAlpha, feather) {
        // Overlap soft elliptical brush marks along the centreline. Filling
        // adjacent paths separately leaves antialiasing seams in Canvas 2D.
        const cx = (x + U) / 2, cy = (y + V) / 2;
        const dx = (X + u) / 2 - cx, dy = (Y + v) / 2 - cy;
        const length = Math.hypot(dx, dy);
        if (length < .01) return;
        const steps = Math.max(1, Math.ceil(length / (feather < .15 ? 2 : 4)));
        const extent = 8 / length;
        for (let i = 0; i < steps; i++) {
          const t = (i + .5) / steps;
          const wx = ((U - x) * (1 - t) + (u - X) * t) / 2;
          const wy = ((V - y) * (1 - t) + (v - Y) * t) / 2;
          const tint = !endColor || color === endColor ? color : '#' + [1, 3, 5].map(k =>
            Math.round(parseInt(color.slice(k, k + 2), 16) * (1 - t) +
              parseInt(endColor.slice(k, k + 2), 16) * t).toString(16).padStart(2, '0')).join('');
          c.save();
          c.transform(wx, wy, dx * extent, dy * extent, cx + dx * t, cy + dy * t);
          c.globalAlpha = (alpha * (1 - t) + endAlpha * t) * length / (7 * steps);
          c.fillStyle = soft(c.createRadialGradient(0, 0, 0, 0, 0, 1), tint, Math.min(.45, feather));
          c.fillRect(-1, -1, 2, 2);
          c.restore();
        }
      }
    };
  }

  // Signed offsets across a curved path, in units of the local half-width.
  function at(p, offset) {
    const d = p.w * offset;
    return { x: p.x + p.nx * d, y: p.y + p.ny * d };
  }
  function line(g, p, q, col, width, alpha) {
    g.strokeLine(p.x, p.y, q.x, q.y, col, width, alpha);
  }
  // Each rail owns one path per uninterrupted run, including its changing
  // colour, width and fade. Keep isolated sparks and cross-stitches separate.
  function trace(g, rail, p, q, color, width, alpha) {
    const path = g.paths.get(rail);
    const last = path?.at(-1);
    const start = { x: p.x, y: p.y, color, width, alpha };
    const end = { x: q.x, y: q.y, color, width, alpha: g.fadeTip ? 0 : alpha };
    if (last && last.x === p.x && last.y === p.y) {
      path[path.length - 1] = start;
      path.push(end);
    } else {
      if (path) g.strokePath(path);
      g.paths.set(rail, [start, end]);
    }
  }

  function finishPaths(g) {
    for (const path of g.paths.values()) g.strokePath(path);
    g.paths.clear();
  }

  function dot(g, p, r, col, alpha) { g.fillCircle(p.x, p.y, r, col, alpha); }
  function band(g, p, q, left, right, col, alpha, nextLeft = left, nextRight = right, endColor, endAlpha = alpha * q.opacity / p.opacity, feather = .18) {
    const a = at(p, left), b = at(q, nextLeft), c = at(q, nextRight), d = at(p, right);
    g.band(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y, col, alpha, endColor, endAlpha, feather);
  }
  function star(g, p, r, alpha) {
    dot(g, p, r * 1.65, '#c597ff', alpha * .16);
    const s = r * .23;
    g.fillQuad(p.x, p.y - r * 1.35, p.x + s, p.y, p.x, p.y + r * 1.35, p.x - s, p.y, '#fffaff', alpha);
    g.fillQuad(p.x - r, p.y, p.x, p.y + s, p.x + r, p.y, p.x, p.y - s, '#d3faff', alpha);
    dot(g, p, r * .29, '#ffffff', alpha);
  }

  function lava(g, p, q, a, colors) {
    // The hot river narrows as black basalt plates close over it.
    band(g, p, q, -1.58, 1.58, colors.glow, a * .15);
    band(g, p, q, -1.05, 1.05, '#481827', a);
    band(g, p, q, -.88, .88, colors.flow, a * (1 - p.t * .84));
    const core = s => .32 * Math.sin(s.id * .73 + s.t * s.spin * 2) + .55 * (s.jitter - .5) + .16 * s.spin;
    const x = at(p, core(p)), y = at(q, core(q));
    trace(g, 'lava', x, y, '#ff9518', 2 + 6 * (1 - p.t), a);
    trace(g, 'core', x, y, '#fff589', 1.5 + 2.7 * (1 - p.t), a);
    const sign = noise(p.id + 16) > .5 ? 1 : -1;
    const depth = .41 + p.jitter * .48 - .28 * p.t;
    band(g, p, q, sign * 1.14, sign * depth, colors.crust, a * .94, sign, sign * (.28 + q.jitter * .68));
    if (p.jitter > .44) line(g, x, at(q, -sign * .86), '#ffcf40', 1.8, a);
    if (p.jitter < .23) return;
    const ember = at(p, sign * (.8 + p.t * (1.1 + p.jitter)));
    ember.y -= p.t * (8 + noise(p.id + 27) * 25);
    ember.x += (p.jitter - .5) * 13;
    dot(g, ember, 4, colors.glow, a * .35);
    dot(g, ember, 1 + p.jitter * 1.5, p.id % 3 ? colors.ember : '#ffec93', a);
  }

  function circuitry(g, p, q, a, colors) {
    // Three copper traces, with staggered diagonal bends and plated through-holes.
    band(g, p, q, -1.12, 1.12, colors.board, a * .85);
    for (let rail = -1; rail <= 1; rail++) {
      const offset = s => rail * .78 + ((s.id + 2 * rail) % 7 < 3 ? .22 : -.22) + s.t * s.spin * .44;
      const x = at(p, offset(p)), y = at(q, offset(q));
      const pulse = Math.pow(.5 + .5 * Math.cos(13 * p.t + rail * 2), 4);
      trace(g, 'glow' + rail, x, y, colors.glow, 5, a * (.12 + .2 * pulse));
      trace(g, 'trace' + rail, x, y, rail ? colors.trace : '#8affda', 1.85, a * (.7 + .3 * pulse));
      trace(g, 'pulse' + rail, x, y, '#e1ffff', 3, pulse * a);
      if ((p.id + rail * 3) % 9 === 0) {
        const node = rail ? at(p, rail * 1.48) : x;
        if (rail) line(g, x, node, colors.node, 1.8, a);
        dot(g, node, 4.1, colors.node, a);
        dot(g, node, 2.25, pulse > .36 ? '#ffffff' : '#053449', a);
      }
    }
  }

  function droplet(g, p, r, a, colors) {
    dot(g, p, r, colors.drop, a * .84);
    dot(g, { x: p.x - r * .29, y: p.y - r * .33 }, r * .44, '#e3ffff', a);
  }
  function liquid(g, p, q, a, colors) {
    const wave = s => Math.sin(s.id * .59 - s.t * 4 + s.spin) * (.19 + .5 * s.t);
    const pinch = s => .68 + .28 * Math.cos(s.id * .78 - s.t * 7);
    const u = wave(p), v = wave(q), w = pinch(p), z = pinch(q);
    band(g, p, q, u - w, u + w, colors.deep, a, v - z, v + z);
    band(g, p, q, u - w * .89, u + w * .37, colors.flow, a, v - z * .89, v + z * .37);
    trace(g, 'crest', at(p, u - w * .74), at(q, v - z * .74), '#c2ffff', 2.5, a);
    trace(g, 'edge', at(p, u + w * .9), at(q, v + z * .9), colors.edge, 1.8, a);
    if (p.id % 3 !== 0) return;
    const sign = p.id % 2 ? 1 : -1;
    const bead = at(p, u + sign * (.7 + p.t * (1.5 + p.jitter)) + p.spin * p.t);
    if (p.t < .51) line(g, at(p, u), bead, colors.drop, 7 * (1 - p.t / .51), a * .78);
    droplet(g, bead, 2.7 + p.jitter * 3.2, a, colors);
  }

  function kintsugi(g, p, q, a, colors) {
    const seam = s => .92 * (s.jitter - .5) + .11 * s.spin;
    const x = at(p, seam(p)), y = at(q, seam(q));
    const sign = noise(p.id + 52) > .5 ? -1 : 1;
    band(g, p, q, -1.13, 1.13, '#11172c', a);
    band(g, p, q, -.99, seam(p), p.id % 4 < 2 ? colors.light : colors.dark, a, -1, seam(q), q.id % 4 < 2 ? colors.light : colors.dark);
    band(g, p, q, seam(p), .96, p.id % 3 ? colors.shade : colors.glaze, a, seam(q), .96, q.id % 3 ? colors.shade : colors.glaze);
    trace(g, 'glow', x, y, '#ffb322', 6, a * .38);
    trace(g, 'gold', x, y, '#ffe07a', 2.9, a);
    if (p.jitter > .32) {
      const end = at(q, sign * 1.12);
      line(g, x, end, '#ffcc52', 1.9, a);
      if (p.id % 3 === 0) {
        const chip = at(q, sign * (1.19 + p.t * 1.48));
        const r = 2 + p.jitter * 2;
        g.fillQuad(chip.x - r, chip.y + r, chip.x - .6 * r, chip.y - r, chip.x + r, chip.y - .6 * r,
          chip.x + .45 * r, chip.y + .4 * r, '#ffc952', a);
      }
    }
    if (p.id % 5 === 0) star(g, x, 5.2 * (1 - p.t), a);
  }

  function starfield(g, p, q, a, colors) {
    // Two wisps twist through the nebula beneath the stars.
    const drift = s => .55 * Math.sin(s.id * .49 + s.spin * s.t * 4);
    const u = drift(p), v = drift(q);
    band(g, p, q, -1.52, 1.52, colors.haze, a * .23);
    band(g, p, q, -1.22, 1.22, '#20104f', a * .7);
    band(g, p, q, u - .93, u + .93, colors.dust, a * .48, v - .93, v + .93);
    band(g, p, q, u - .59, u + .59, colors.cloud, a * .46, v - .59, v + .59);
    band(g, p, q, -u - .54, -u + .54, colors.wisp, a * .28, -v - .54, -v + .54);
    trace(g, 'wisp', at(p, -u), at(q, -v), '#ffc1ff', 2.6, a * .31);
    const position = s => at(s, (s.jitter - .5) * 2.54);
    const x = position(p), y = position(q);
    const twinkle = .53 + .47 * Math.cos(p.id * 3.6 + p.t * 12);
    if (p.id % 8 < 4) trace(g, 'stars', x, y, '#c4aeff', 1.35, a * .78);
    if (p.id % 4 === 0) star(g, x, 5.2 + twinkle * 3.2, a);
    else dot(g, x, 1.3 + twinkle * 1.1, '#fffaff', a);
    dot(g, at(p, (noise(p.id + 74) - .5) * 3.3), 1.2, '#9efbff', a);
    if (p.id % 14 === 0) {
      const head = at(p, -1.8 + 4 * p.t);
      const end = { x: head.x + p.ny * 20 - p.nx * 8, y: head.y - p.nx * 20 - p.ny * 8 };
      line(g, end, head, '#81cdff', 3.5, a * .46);
      line(g, end, head, '#c1faff', 1.45, a);
      star(g, head, 5.5, a);
    }
  }

  // A tapered spark with a bright leading tip, also used on hard impacts.
  function spark(g, tip, dx, dy, length, width, color, a) {
    const x = tip.x - dx * length, y = tip.y - dy * length;
    g.fillTriangle(x, y, tip.x - dy * width, tip.y + dx * width,
      tip.x + dy * width, tip.y - dx * width, color, a);
    dot(g, tip, width * .95, '#ffffff', a);
  }

  function metallic(g, p, q, a, colors) {
    // Two burnished skate cuts. Sparks skip outwards, flaring as they land.
    const sign = noise(p.id + 81) > .5 ? 1 : -1;
    band(g, p, q, -.65, .65, colors.iron, a * .54);
    for (const rail of [-.61, .61]) {
      trace(g, rail, at(p, rail), at(q, rail), colors.steel, 2.3, a * .82);
    }
    const bounce = Math.abs(Math.sin(p.t * 10 + p.jitter * 3));
    const tip = at(p, sign * (.4 + p.t * (1 + p.jitter) + bounce * .87) + p.spin * p.t);
    const drift = sign * (.03 + .42 * p.jitter);
    const length = (7 + p.power * 31) * (.35 + .65 * p.jitter) * (1 - p.t * .65);
    spark(g, tip, -p.ny + drift * p.nx, p.nx + drift * p.ny, length, 2.1, colors.spark, a);
    if (bounce < .32) star(g, tip, 6 - bounce * 10, a);
    trace(g, 'shine', p, q, '#f4fcff', 1.7, a * (.34 + .28 * Math.cos(p.t * 12)));
  }

  function glossy(g, p, q, a, colors) {
    // Keep the silhouette smooth. A reflected strip light travels across the glass.
    const roll = s => .47 * Math.sin(7 * s.t + s.spin * 1.6);
    const u = roll(p), v = roll(q);
    const reflection = s => Math.pow(.5 + .5 * Math.cos(14 * s.t - 5), 6);
    const glint = reflection(p);
    band(g, p, q, -1, 1, colors.shade, a * .86);
    band(g, p, q, -.94, u, colors.glass, a * .92, -.94, v);
    band(g, p, q, u - .31, u + .28, colors.rim, a * .36, v - .31, v + .28);
    band(g, p, q, u - .17, u + .07, '#faffff', a * (.6 + .4 * glint), v - .17, v + .07, null, q.opacity * (.6 + .4 * reflection(q)));
    trace(g, 'left', at(p, -.97), at(q, -.97), colors.rim, 1.7, a);
    trace(g, 'right', at(p, .93), at(q, .93), colors.rim, 2.3, a * .74);
    if (glint > .03) {
      line(g, at(p, -.7), at(q, .78), '#ffffff', 5.5, a * glint * .84);
      dot(g, at(p, u), p.w * 1.3, '#e4fdff', a * glint * .22);
    }
  }

  function iridescent(g, p, q, a, colors) {
    // Fold the bands around each other as spin moves the crest across the path.
    const crest = s => .45 * Math.sin(s.id * .34 - s.t * 5 + s.spin * 2);
    const u = crest(p), v = crest(q), spectrum = colors.spectrum;
    const hue = s => Math.floor(s.id * 1.83 - s.t * 34 + s.spin * 12);
    const start = hue(p), end = hue(q);
    const tint = (offset, base = start) => spectrum[(base + offset) % spectrum.length];
    band(g, p, q, -1.39, 1.39, tint(8), a * .76, -1.39, 1.39, tint(8, end));
    band(g, p, q, -1.12, u + .18, tint(0), a, -1.12, v + .18, tint(0, end));
    band(g, p, q, u - .19, u + .23, tint(8), a, v - .19, v + .23, tint(8, end));
    band(g, p, q, u - .18, 1.12, tint(16), a, v - .18, 1.12, tint(16, end));
    trace(g, 'crest', at(p, u), at(q, v), '#ffffff', 1.7, a * .68);
    trace(g, 'rim', at(p, 1.19), at(q, 1.19), tint(20), 1.6, a * .8);
  }

  function prism(g, center, dx, dy, length, width, colors, a) {
    const x = center.x, y = center.y, lx = dx * length, ly = dy * length;
    const wx = -dy * width, wy = dx * width;
    g.fillTriangle(x - lx, y - ly, x + wx, y + wy, x + lx, y + ly, colors.shadow, a);
    g.fillTriangle(x - lx, y - ly, x - wx, y - wy, x + lx, y + ly, colors.face, a);
    g.fillTriangle(x - wx, y - wy, x + wx, y + wy, x - lx, y - ly, colors.facet, a * .65);
    g.strokeLine(x - lx, y - ly, x - wx, y - wy, '#edffff', 1.3, a);
  }

  function crystalline(g, p, q, a, colors) {
    const ridge = s => (s.jitter - .5) * .8;
    band(g, p, q, -.77, ridge(p), colors.shadow, a * .65, -.77, ridge(q));
    band(g, p, q, ridge(p), .71, colors.face, a * .52, ridge(q), .71);
    const sign = noise(p.id + 117) > .5 ? 1 : -1;
    const split = unit((p.t - .45) * 2.5);
    const reach = .09 + .74 * p.jitter + split * 1.45;
    const center = at(p, sign * reach + p.spin * split);
    const angle = Math.atan2(p.ny, p.nx) + sign * (.17 + noise(p.id + 31) * 1.46 + split * 1.6);
    const r = (9 + p.jitter * 8) * (.48 + .52 * unit(p.t * 5)) * (1 - split * .58);
    prism(g, center, Math.cos(angle), Math.sin(angle), r, r * .46, colors, a);
    if (p.jitter > .59) {
      const fleck = at(p, -sign * (1.13 + split * 1.8));
      prism(g, fleck, p.ny, -p.nx, r * .61, r * .28, colors, a);
      if (p.t < .43) star(g, center, 5 * Math.sin(Math.PI * p.t / .43), a);
    }
  }

  function pearl(g, center, r, a, colors) {
    const { x, y } = center;
    dot(g, center, r * 1.43, colors.rose, a * .18);
    dot(g, center, r, colors.sheen, a);
    g.fillCircle(x - .08 * r, y - .1 * r, r * .91, colors.rose, a);
    g.fillCircle(x - .16 * r, y - .23 * r, r * .74, colors.shell, a);
    g.fillCircle(x - .31 * r, y - .45 * r, r * .29, '#fffef6', a);
  }

  function pearlescent(g, p, q, a, colors) {
    const drift = s => Math.sin(s.id * .53 + s.spin * 2 + s.t * 4) * (.32 + s.t);
    const u = drift(p), v = drift(q);
    const x = at(p, u), y = at(q, v);
    band(g, p, q, u - .88, u + .88, colors.rose, a * .23, v - .88, v + .88);
    trace(g, 'strand', x, y, colors.shell, 2.1, a * (1 - p.t));
    if (p.id % 2 === 0) {
      pearl(g, x, (5 + p.jitter * 4.6) * (1 - p.t * .36), a, colors);
    } else {
      const side = p.id % 4 === 1 ? 1 : -1;
      pearl(g, at(p, side * (.82 + p.t * 1.52)), 2.2 + p.jitter * 2, a * .84, colors);
    }
  }

  function marble(g, p, q, a, colors) {
    // Fold smaller veins back into the main vein as the stone fades.
    const fold = s => Math.sin(s.id * .53 + s.spin * s.t * 2.7) * .57 + (s.jitter - .5) * .38;
    const fork = s => .95 * Math.sin(s.id * .72 - s.t * 2);
    const u = fold(p), v = fold(q);
    const m = u + fork(p) * (1 - Math.abs(u)), n = v + fork(q) * (1 - Math.abs(v));
    const rim = s => .17 * Math.cos(s.id * .51 + s.spin);
    band(g, p, q, -1.07 + rim(p), 1.07 + rim(p), colors.stone, a * .96, -1.07 + rim(q), 1.07 + rim(q));
    trace(g, 'rim', at(p, -.95 + rim(p)), at(q, -.95 + rim(q)), '#fffdf2', 1.8, a * .75);
    band(g, p, q, u - .36, u + .33, colors.cloud, a * .76, v - .36, v + .33);
    band(g, p, q, m, u, colors.vein, a * .39, n, v);
    trace(g, 'vein', at(p, u), at(q, v), colors.vein, 2.1, a);
    trace(g, 'light', at(p, m), at(q, n), '#fffdfa', 1.65, a);
    if (p.jitter > .6) line(g, at(p, u), at(q, u < 0 ? -1 : 1), colors.vein, 1.35, a * .86);
  }

  function velvet(g, p, q, a, colors) {
    // Overlap soft tufts and comb the fibres along the turn.
    const sweep = s => Math.sin(s.id * .41 - s.t * 4) * .43 + s.spin * s.t;
    const u = sweep(p), v = sweep(q);
    const light = s => .5 + .5 * Math.sin(s.id * .65 + s.t * 7);
    const w = .85 + p.t * .83, z = .85 + q.t * .83;
    band(g, p, q, u - w * 1.59, u + w * 1.59, colors.pile, a * .18, v - z * 1.59, v + z * 1.59);
    band(g, p, q, u - w, u + w, colors.base, a * .8, v - z, v + z);
    band(g, p, q, u - w * .9, u + w * .64, colors.pile, a * (.53 + .32 * light(p)),
      v - z * .9, v + z * .64, null, q.opacity * (.53 + .32 * light(q)));
    for (let k = 0; k < 5; k++) {
      const offset = (k - 2) * .53 + (noise(p.id + 71 * k) - .5) * .68;
      const end = at(p, u + offset * w * 1.28);
      const length = 5 + noise(p.id * 5 + k) * 19;
      end.x -= p.ny * length;
      end.y += p.nx * length;
      const root = at(q, v + offset * z * .85);
      line(g, root, end, colors.pile, 5.2, a * .29);
      line(g, root, end, k % 2 ? colors.nap : colors.pile, 1.5 + p.jitter, a * (.24 + .42 * light(p)));
    }
  }

  function frostBranch(g, start, dx, dy, length, a, colors) {
    const x = start.x, y = start.y, u = dx * length, v = dy * length;
    g.strokeLine(x, y, x + u, y + v, colors.rime, 2.3, a);
    for (const side of [-1, 1]) {
      g.strokeLine(x + u * .47, y + v * .47, x + u * .8 - side * v * .32,
        y + v * .8 + side * u * .32, '#f3ffff', 1.55, a);
    }
  }

  function frosted(g, p, q, a, colors) {
    const growth = unit(p.t * 5) * unit((1 - p.t) * 2.7);
    const side = p.id % 2 ? 1 : -1;
    const reach = (10 + p.jitter * 13) * growth;
    const lean = .49 + side * p.spin * .3;
    band(g, p, q, -.81, .81, colors.ice, a * .55);
    trace(g, 'rime', p, q, colors.rime, 3, a * .93);
    if (reach < 1) return;
    frostBranch(g, p, side * p.nx - lean * p.ny, side * p.ny + lean * p.nx, reach, a, colors);
    if (p.id % 6 === 0) {
      const flake = at(p, -1.56 - .63 * p.t);
      for (let k = 0; k < 3; k++) {
        const angle = k * Math.PI / 3 + p.spin * p.t;
        const x = Math.cos(angle) * 6 * growth, y = Math.sin(angle) * 6 * growth;
        g.strokeLine(flake.x - x, flake.y - y, flake.x + x, flake.y + y, '#edffff', 1.9, a);
      }
    }
  }

  // Irregular fragments roll around a long edge, exposing a lighter face.
  function chip(g, center, angle, size, color, a) {
    const { x, y } = center;
    const u = Math.cos(angle) * size, v = Math.sin(angle) * size;
    const flat = .32 + .56 * Math.abs(Math.cos(2 * angle)), dx = -v * flat, dy = u * flat;
    g.fillQuad(x - u, y - v, x + u * .28 - dx, y + v * .28 - dy, x + u, y + v,
      x + dx - u * .45, y + dy - v * .45, color, a);
    g.fillTriangle(x - u, y - v, x + u * .28 - dx, y + v * .28 - dy, x, y, '#ffffff', a * .3);
  }

  function terrazzo(g, p, q, a, colors) {
    const scatter = unit((p.t - .16) * 1.75);
    band(g, p, q, -.99, .99, colors.stone, a * (1 - scatter) * .82);
    for (let k = 0; k < 3; k++) {
      const id = p.id * 3 + k, roll = noise(id);
      const side = (k - 1) * .65 + .67 * (noise(id + 91) - .5);
      const spread = (noise(id + 18) - .5) * 3.8;
      const center = at(p, side + scatter * (side + spread + p.spin));
      const along = (noise(id + 57) - .5) * (8 + 16 * scatter);
      center.x += p.ny * along;
      center.y -= p.nx * along;
      const color = colors.chips[Math.floor(noise(id + 39) * colors.chips.length)];
      chip(g, center, roll * 5 + scatter * (2 + side), 2.6 + roll * 3.3, color, a);
    }
  }

  function fracture(g, from, to, a, colors) {
    trace(g, 'glow', from, to, colors.glow, 7, a * .21);
    trace(g, 'edge', from, to, colors.edge, 3.5, a * .9);
    trace(g, 'tip', from, to, colors.tip, 1.65, a);
  }

  function crackle(g, p, q, a, colors) {
    // Irregular cells share broken edges on each side of a traveling flash.
    const fault = s => (noise(s.id * 17) - .5) * 1.53 + .25 * s.spin;
    const x = at(p, fault(p)), y = at(q, fault(q));
    const pulse = Math.exp(-((p.t - .31) ** 2) * 94);
    for (const side of [-1, 1]) {
      const rim = s => side * (.92 + .91 * noise(s.id * 3 + side));
      const u = rim(p), v = rim(q);
      const edge = at(p, u), next = at(q, v);
      const flash = a * (.55 + .45 * pulse) * (1 - p.t);
      band(g, p, q, fault(p), u, colors.glow, flash * .22, fault(q), v);
      if (noise(p.id + side * 54) > .23) trace(g, side, edge, next, colors.edge, 1.7, flash);
      if (noise(p.id + side * 77) < .52) continue;
      const knee = at(q, (v + fault(p)) * .5);
      g.strokePath([
        { ...x, color: colors.tip, width: 1.9, alpha: flash },
        { ...knee, color: colors.tip, width: 2, alpha: flash },
        { ...edge, color: colors.edge, width: 2.1, alpha: flash }
      ]);
      if (p.jitter < .46) line(g, edge, at(q, side * 2.13), colors.tip, 1.2, flash);
    }
    fracture(g, x, y, a * (.74 + .26 * pulse), colors);
    if (pulse > .6) dot(g, x, 4.6, '#fff4ca', pulse * a * .58);
  }

  // Short foil panels split into offset color reflections as the film fades.
  function holographic(g, p, q, a, colors) {
    const shift = s => (noise(s.id * 7) - .5) * (.35 + 1.55 * s.t) + s.spin * s.t;
    const u = shift(p), v = shift(q);
    const panel = Math.floor(p.id / 3);
    const sweep = p.t * 11 + panel * 2.4 + p.spin;
    const shine = .5 + .5 * Math.sin(sweep);
    const front = colors.facets[panel % 6], back = colors.facets[(panel + 2) % 6];
    const x = at(p, u - .93), y = at(p, u + .93), z = at(q, v + .93), w = at(q, v - .93);
    band(g, p, q, u - 1, u + 1, colors.film, a, v - 1, v + 1);
    const flip = p.id % 2;
    const left = flip ? x : y, right = flip ? z : w;
    g.fillTriangle(x.x, x.y, y.x, y.y, right.x, right.y, front, a * (.37 + .63 * shine));
    g.fillTriangle(left.x, left.y, z.x, z.y, w.x, w.y, back, a * (.98 - .6 * shine));
    trace(g, 'left', at(p, u - 1.23), at(q, v - 1.23), colors.facets[0], 1.8, a * .86);
    trace(g, 'right', at(p, u + 1.23), at(q, v + 1.23), colors.facets[3], 1.8, a * .86);
    if (p.id % 3 === 0) line(g, left, right, '#ffffff', 2.1, a * (.45 + .55 * shine));
    if (p.jitter > .63) {
      const echo = at(p, u + (p.id % 2 ? 1 : -1) * (1.45 + 1.6 * p.t));
      g.fillTriangle(echo.x, echo.y, echo.x + 8 * p.ny, echo.y - 8 * p.nx,
        echo.x + 5 * p.nx, echo.y + 5 * p.ny, back, a);
    }
  }

  function splinter(g, pos, dx, dy, size, colors, a) {
    g.fillTriangle(pos.x - size * dx, pos.y - size * dy, pos.x + size * dx, pos.y + size * dy,
      pos.x - dy * 3, pos.y + dx * 3, colors.sap, a);
    g.strokeLine(pos.x, pos.y, pos.x + dx * size, pos.y + dy * size, colors.wood, 1.6, a);
  }

  function woodgrain(g, p, q, a, colors) {
    // Stain lines follow the timber and part around the knots.
    const grain = s => .19 * Math.sin(s.id * .4 + s.spin * 2) + .08 * s.jitter;
    const knot = s => Math.max(0, 1 - ((s.id % 11 - 5) / 2.7) ** 2);
    const u = grain(p), v = grain(q), h = knot(p), k = knot(q);
    band(g, p, q, -1.12, 1.12, colors.wood, a);
    for (const side of [-1, 1]) {
      const x = u + side * (.12 + h * .56), y = v + side * (.12 + k * .56);
      trace(g, 'grain' + side, at(p, x), at(q, y), colors.grain, 1.7, a * .88);
      trace(g, 'sap' + side, at(p, x * .61 + side * .42), at(q, y * .61 + side * .42), colors.sap, 1.8, a * .88);
      trace(g, 'rim' + side, at(p, u * .65 + side * (.74 + .2 * h)), at(q, v * .65 + side * (.74 + .2 * k)), colors.grain, 1.3, a * .69);
    }
    band(g, p, q, u - .32 * h, u + .32 * h, colors.grain, a * .92, v - .32 * k, v + .32 * k);
    if (p.jitter > .68) {
      const side = noise(p.id + 94) > .5 ? 1 : -1, pos = at(p, side * (1.16 + p.t * (1 + p.jitter)));
      const angle = Math.atan2(-p.nx, p.ny) + side * (.07 + p.t * noise(p.id + 33) * 1.3);
      splinter(g, pos, Math.cos(angle), Math.sin(angle), 3 + p.jitter * 5, colors, a);
    }
  }

  function puff(g, pos, r, phase, colors, a) {
    dot(g, pos, r * 1.48, colors.tuft, a * .19);
    dot(g, pos, r, colors.shade, a);
    for (let j = 0; j < 5; j++) {
      const angle = phase + j * Math.PI * .4;
      const x = Math.cos(angle), y = Math.sin(angle);
      g.fillCircle(pos.x + x * r * .73, pos.y + y * r * .73, r * .58, y > .25 ? colors.tuft : colors.fluff, a * .94);
      if (j % 2) g.strokeLine(pos.x + x * r, pos.y + y * r, pos.x + x * r * 1.64, pos.y + y * r * 1.64, colors.fluff, 1.55, a * .73);
    }
    g.fillCircle(pos.x, pos.y - .08 * r, r * .69, colors.fluff, a);
  }

  function plush(g, p, q, a, colors) {
    const bounce = Math.abs(Math.sin(p.t * 8 + p.jitter * 2));
    const sway = Math.sin(p.id * .7 + p.spin * 2 + p.t * 3);
    const side = p.id % 2 ? 1 : -1;
    const offset = side * (.09 + p.t * 1.04) + sway * .44;
    const tuft = at(p, offset);
    tuft.y -= bounce * p.t * 10;
    const r = (7.2 + p.jitter * 5) * (.72 + .36 * bounce) * (1 - .49 * p.t);
    band(g, p, q, -.93, .93, colors.tuft, a * .42 * (1 - p.t), -.93, .93, null, q.opacity * .42 * (1 - q.t));
    puff(g, tuft, r, p.t * (2 + p.spin), colors, a);
    if (p.id % 3 === 1) {
      const lint = at(p, -side * (1.08 + p.t * 1.93));
      dot(g, lint, 2.5, colors.tuft, a);
      dot(g, { x: lint.x + 2, y: lint.y - 2 }, 1.9, colors.fluff, a);
    }
  }

  function lacquered(g, p, q, a, colors) {
    // The brush separates into fine bristles. A white streak travels over the wet edge.
    const stroke = s => .27 * Math.sin(s.id * .3 + s.spin * 2) + .12 * s.jitter;
    const u = stroke(p), v = stroke(q), spread = p.t * p.t;
    const flash = Math.pow(.5 + .5 * Math.cos(p.t * 15 - 5), 4);
    band(g, p, q, u - 1.07, u + 1.1, colors.ink, a * (1 - spread), v - 1.07, v + 1.1);
    band(g, p, q, u - .83, u + .56, colors.polish, a, v - .83, v + .56);
    for (const side of [-1, 1]) {
      const bristle = side * (1 + spread * .78), next = side * (1 + q.t * q.t * .78);
      trace(g, side, at(p, u + bristle), at(q, v + next), colors.edge, 2, a * .81);
      if (p.jitter > .3) trace(g, 'bristle' + side, at(p, u + bristle * 1.29), at(q, v + next * 1.29), colors.polish, 2.8, a);
    }
    trace(g, 'shine', at(p, u - .41), at(q, v - .41), '#fff1d7', 1.5 + flash * 2.1, a * (.41 + .59 * flash));
    if (p.jitter > .7) {
      const spot = at(p, (p.id % 2 ? 1 : -1) * (1.4 + p.t * 1.65));
      dot(g, spot, 3.9 * p.jitter, colors.polish, a);
      g.fillCircle(spot.x - 1, spot.y - 1, 1.1, '#fff2d5', a);
    }
  }

  function damascus(g, p, q, a, colors) {
    const fold = s => Math.sin(s.id * .88 + s.spin * 1.7 - s.t * 2.5);
    const u = fold(p), v = fold(q);
    const glint = Math.pow(.5 + .5 * Math.cos(p.t * 18 - 4), 3);
    band(g, p, q, -1.18, 1.18, colors.dark, a);
    const offset = (j, n, s) => j * .43 + (.57 - Math.abs(j) * .19) * n + .15 * Math.sin(j * 2 + s.id * .4);
    for (let j = -2; j <= 2; j++) {
      const x = offset(j, u, p), y = offset(j, v, q);
      const width = j % 2 ? .23 : .13;
      band(g, p, q, x - width, x + width, j % 2 ? colors.steel : colors.silver, a, y - width, y + width);
      trace(g, j, at(p, x), at(q, y), '#ffffff', 1.8, a * glint);
    }
    trace(g, 'edge', at(p, 1.14), at(q, 1.14), colors.silver, 1.7, a);
    if (p.id % 7 === 0) star(g, at(p, u), 2 + 5 * glint, a);
  }

  // Pools of color flare at different depths in a cloudy, translucent opal.
  function opalFire(g, pos, r, color, a) {
    dot(g, pos, r * 1.58, color, a * .12);
    dot(g, pos, r, color, a * .38);
    dot(g, pos, r * .57, color, a * .82);
    g.fillCircle(pos.x - r * .18, pos.y - r * .23, r * .23, '#fffbe9', a * .9);
  }

  function opalescent(g, p, q, a, colors) {
    const drift = s => .52 * Math.sin(s.id * .52 + s.spin * 1.8 + s.t * 4);
    const u = drift(p), v = drift(q);
    const mist = a * (1 - .35 * p.t);
    band(g, p, q, u - 1.36, u + 1.36, colors.mist, mist * .18, v - 1.36, v + 1.36);
    band(g, p, q, u - .85, u + .85, colors.mist, mist * .4, v - .85, v + .85);
    band(g, p, q, -u - .63, -u + .63, '#fff5e7', mist * .28, -v - .63, -v + .63);
    const flare = .5 + .5 * Math.cos(p.t * 12 + p.jitter * 6);
    const pos = at(p, u + (p.jitter - .5) * (1.65 + p.t));
    const fire = colors.fire[Math.floor(noise(p.id + 29) * colors.fire.length)];
    const cloud = at(q, v * .43 + (p.jitter - .5) * 1.2);
    line(g, pos, cloud, fire, p.w * 1.24, a * .39);
    opalFire(g, pos, 5 + flare * 5, fire, a * (.69 + .31 * flare));
    if (p.id % 4 === 0) star(g, at(p, -u * 2), 2 + 4 * flare, a * .92);
  }

  function satin(g, p, q, a, colors) {
    // Signed width swaps the lit face and underside as the ribbon turns edge-on.
    const turn = s => s.id * .29 - s.t * 2.7 + s.spin * 2;
    const start = turn(p), end = turn(q);
    // Bring the twisting crest back to the shared path at the tapered tips.
    const u = .84 * Math.sin(start) * (1 - (p.taper || 0));
    const v = .84 * Math.sin(end) * (1 - (q.taper || 0));
    const w = 1.36 * Math.cos(start), z = 1.36 * Math.cos(end);
    // Shade both ends from the same continuous fold. Split at zero width
    // so neither triangle crosses over the other as the underside turns up.
    const crosses = w * z < 0;
    const f = crosses ? w / (w - z) : .5;
    const mix = (x, y) => x + f * (y - x);
    const mid = { x: mix(p.x, q.x), y: mix(p.y, q.y), w: mix(p.w, q.w),
      nx: mix(p.nx, q.nx), ny: mix(p.ny, q.ny), opacity: mix(a, q.opacity) };
    const angle = mix(start, end);
    const center = .84 * Math.sin(angle) * (1 - mix(p.taper || 0, q.taper || 0));
    const width = crosses ? 0 : 1.36 * Math.cos(angle);
    fold(p, mid, u, center, w, width);
    fold(mid, q, center, v, width, z);

    function fold(p, q, u, v, w, z) {
      const shine = x => Math.exp(-5 * (x + .12) ** 2);
      const light = shine(u), next = shine(v);
      const layer = (center, width, color, from, to, core) =>
        band(g, p, q, u + (center - width) * w, u + (center + width) * w, color,
          p.opacity * from, v + (center - width) * z, v + (center + width) * z,
          null, q.opacity * to, core);
      layer(0, 1, colors.back, 1, 1, .76);
      layer(-.19, .84, colors.silk, .75 + .18 * w, .75 + .18 * z, .12);
      layer(-.24, .68, colors.light, .86 * light, .86 * next, .01);
      layer(-.32, .26, '#fff9e6', light * light, next * next, .01);
      layer(-.92, .09, colors.light, .74, .74, .04);
      layer(.91, .1, colors.silk, .84, .84, .04);
    }
  }

  function leather(g, p, q, a, colors) {
    const bend = s => .22 * Math.sin(s.id * .29 + s.spin);
    const u = bend(p), v = bend(q);
    const loose = unit((p.t - .39) * 2.16);
    band(g, p, q, u - 1.08, u + 1.08, colors.edge, a, v - 1.08, v + 1.08);
    band(g, p, q, u - .88, u + .88, colors.hide, a, v - .88, v + .88);
    for (const side of [-1, 1]) {
      const seam = .68 * side;
      const w = 2.7 / p.w, z = 2.7 / q.w;
      band(g, p, q, u + seam - w, u + seam + w, colors.edge, a * .85, v + seam - z, v + seam + z);
      const curl = s => side * unit((s.t - .39) * 2.16) * (1.5 + Math.sin(s.id * .82 + s.spin));
      const x = at(p, u + seam + curl(p));
      const y = at(q, v + seam + curl(q));
      // Leave a stitch hole between the lengths of waxed thread.
      const length = .58 + loose * .42;
      const end = { x: x.x + (y.x - x.x) * length, y: x.y + (y.y - x.y) * length };
      dot(g, x, 1.9, '#3b1c19', a);
      line(g, x, end, colors.thread, 2.35, a);
    }
    if (p.jitter > .56) dot(g, at(p, u + p.jitter - .78), 1.45, colors.edge, a * .72);
  }

  function denim(g, p, q, a, colors) {
    // The diagonal twill gives way to loose, independently curling warp threads.
    const fray = s => unit((s.t - .21) * 1.83);
    const loose = fray(p);
    band(g, p, q, -1.04, 1.04, colors.warp, a * (1 - loose));
    for (let j = -2; j <= 2; j++) {
      const strand = s => j * .43 + fray(s) * (j * .47 + Math.sin(s.id * .78 + 2 * j + 3 * s.spin) * .72);
      trace(g, j, at(p, strand(p)), at(q, strand(q)), j % 2 ? colors.fringe : colors.weft,
        j % 2 ? 1.65 : 2.5, a * (.41 + .59 * loose));
    }
    const cross = at(q, .12);
    line(g, at(p, -.98), cross, colors.weft, 3.2, a * (1 - loose));
    line(g, at(p, -.12), at(q, .98), colors.fringe, 2.3, a * (1 - loose) * .75);
    if (p.jitter > .45) {
      const side = noise(p.id + 7) > .5 ? 1 : -1;
      const thread = at(p, side * (1.12 + .47 * p.jitter + loose));
      thread.x -= p.ny * 9;
      thread.y += p.nx * 9;
      line(g, at(q, side), thread, colors.fringe, 1.5, a * .87);
    }
  }

  function carbonFiber(g, p, q, a, colors) {
    // Stagger the over-under pattern by a row on each strip of graphite.
    const split = unit((p.t - .38) * 2.19);
    band(g, p, q, -1.18, 1.18, colors.resin, a * (1 - split));
    for (let j = 0; j < 4; j++) {
      const over = (p.id + j) % 2 === 0;
      const offset = (j - 1.5) * (.55 + split * .65) + split * (noise(p.id + 11 * j) - .5) * 1.82;
      const lean = .09 + split * (noise(p.id * 4 + j) - .5 + p.spin * .42);
      const gleam = .5 + .5 * Math.cos(p.t * 13 + j * .76 + p.spin);
      const base = over ? colors.tow : colors.resin;
      const end = over ? colors.sheen : colors.tow;
      band(g, p, q, offset - .25 - lean, offset + .25 - lean, base, a,
        offset - .25 + lean, offset + .25 + lean, end);
      if (over) line(g, at(p, offset - lean), at(q, offset + lean), colors.sheen, 2, a * gleam);
      else line(g, at(p, offset - .24 - lean), at(p, offset + .24 - lean), colors.tow, 1.35, a * .81);
    }
  }

  function hammeredMetal(g, p, q, a, colors) {
    // Light sweeps from the lip to the bottom of each stamped depression.
    const pulse = .5 + .5 * Math.cos(p.t * 19 + p.spin);
    band(g, p, q, -1.07, 1.07, colors.steel, a);
    for (const side of [-1, 1]) {
      const shift = noise(p.id * 3 + side);
      const c = at(p, side * (.49 + (shift - .5) * .44));
      c.x += (q.x - p.x) * (.5 + side * .23 + (p.jitter - .5) * .37);
      c.y += (q.y - p.y) * (.5 + side * .23 + (p.jitter - .5) * .37);
      const r = p.w * (.34 + .3 * noise(p.id + side));
      const angle = 1.26 + side * pulse * .98 + p.spin + (shift - .5) * 1.76;
      dot(g, c, r, colors.dent, a);
      dot(g, c, r * .77, colors.steel, a * (.33 + .5 * pulse));
      g.strokeArc(c.x, c.y, r, angle - 1.02, angle + 1.02, colors.rim, 2.4, a);
      g.strokeArc(c.x, c.y, r * .77, angle + 2.64, angle + 3.55, '#ffffff', 1.65, a * pulse);
    }
    if (p.id % 5 === 0) {
      g.strokeArc(p.x, p.y, 5 + p.t * 27, 0, 2 * Math.PI, colors.rim, 1.7, a * (1 - p.t));
      star(g, at(p, .7), 3 + 4 * pulse, a);
    }
  }

  function granite(g, p, q, a, colors) {
    const crumble = unit((p.t - .25) * 1.92);
    const edge = s => .75 + s.jitter * .48;
    band(g, p, q, -edge(p), edge(q), colors.rock, a * (1 - crumble), -edge(q), edge(p));
    for (let j = 0; j < 3; j++) {
      const n = p.id * 3 + j, size = noise(n + 72);
      const offset = (j - 1) * (.68 + crumble) + (noise(n) - .5) * (.66 + 2.3 * crumble);
      const c = at(p, offset + p.spin * crumble);
      const dx = (size - .5) * (10 + 15 * crumble);
      c.x += p.ny * dx;
      c.y -= p.nx * dx;
      const col = size < .3 ? '#252338' : size < .7 ? colors.feldspar : colors.rock;
      chip(g, c, noise(n + 120) * 6 + crumble * 3, (4 + 5 * size) * (1 - crumble * .43), col, a);
      g.fillCircle(c.x + 2, c.y - 1, 1.6, j === 1 ? '#191829' : colors.mica, a);
    }
    if (p.jitter > .71) star(g, at(p, -.55), 5 * Math.abs(Math.sin(p.t * 11)), a);
  }

  function sandstone(g, p, q, a, colors) {
    // Narrow sediment layers disperse into drifting grains.
    const lift = s => s.t * s.t * (2.1 + s.spin);
    const seam = s => .18 * Math.sin(s.id * .46) + .09 * Math.sin(s.id * .93 + 1.2) - lift(s);
    const u = seam(p), v = seam(q);
    const sediment = s => s.opacity * (1 - unit((s.t - .12) * 1.65));
    const strength = sediment(p);
    const w = 1.85 + 1.48 * p.t, z = 1.85 + 1.48 * q.t;
    band(g, p, q, u - w, u + w, colors.sand, a * .1, v - z, v + z);
    band(g, p, q, u - 1, u + 1, colors.clay, strength, v - 1, v + 1, null, sediment(q));
    band(g, p, q, u - .74, u + .15, colors.sand, strength, v - .74, v + .15, null, sediment(q));
    trace(g, 'dust', at(p, u + .51), at(q, v + .51), colors.dust, 2.3, strength);
    for (let j = 0; j < 4; j++) {
      const n = p.id * 4 + j;
      const c = at(p, u + (noise(n) - .5) * (1.95 + p.t * 4.1));
      const wind = noise(n + 63) * (8 + p.t * 19);
      c.x -= p.ny * wind;
      c.y += p.nx * wind;
      if (j === 0) g.strokeLine(c.x, c.y, c.x + p.ny * 19, c.y - p.nx * 19, colors.sand, 6, a * .12);
      dot(g, c, 1.05 + 1.35 * noise(n + 98), j % 2 ? colors.sand : colors.dust, a);
    }
  }

  function glassBlade(g, c, angle, length, colors, a, side = 1) {
    const dx = Math.cos(angle) * length, dy = Math.sin(angle) * length;
    const x = c.x, y = c.y, X = x + dx, Y = y + dy;
    const u = x + dx * .24 - side * dy * .34, v = y + dy * .24 + side * dx * .34;
    const m = x + dx * .61 - side * dy * .24, n = y + dy * .61 + side * dx * .24;
    g.fillQuad(x, y, u, v, m, n, X, Y, colors.glass, a, colors.facet);
    g.fillTriangle(x + side * dy * .36, y - side * dx * .36, x, y, X, Y, colors.glass, a);
    g.strokePath([
      { x: u, y: v, color: colors.edge, width: 1.8, alpha: a * .65 },
      { x: m, y: n, color: colors.edge, width: 2, alpha: a },
      { x: X, y: Y, color: colors.edge, width: 2.2, alpha: a }
    ]);
    g.strokeLine(m, n, (m + X) / 2, (n + Y) / 2, '#faf1ff', 1.4, a);
  }

  function obsidian(g, p, q, a, colors) {
    const split = unit((p.t - .4) * 2.2), side = p.id % 2 ? 1 : -1;
    band(g, p, q, -1, 1, colors.glass, a * (1 - split));
    const tilt = noise(p.id + 89) - .5;
    const angle = Math.atan2(p.nx, -p.ny) - side * (.27 + tilt * .76 + split * tilt * 2.6);
    const c = at(q, side * (.23 + split * .97) + (p.jitter - .5) * .9 + p.spin * split);
    glassBlade(g, c, angle, (20 + p.jitter * 19) * (1 - split * .52), colors, a, -side);
    if (p.jitter > .62) glassBlade(g, at(p, -side * (1 + split)), angle + side * .63, 12, colors, a, side);
  }

  function bubble(g, c, r, colors, a, pop) {
    if (pop > 0) {
      for (let j = 0; j < 4; j++) {
        const angle = j * Math.PI / 2 + .55, d = r * (1 + pop * .88);
        g.fillCircle(c.x + d * Math.cos(angle), c.y + d * Math.sin(angle), 2 * (1 - pop), colors.rim, a);
      }
      return;
    }
    dot(g, c, r, colors.film, a * .25);
    g.strokeArc(c.x, c.y, r, 0, 2 * Math.PI, colors.rim, 1.65, a);
    g.strokeArc(c.x, c.y, r * .89, .6, 1.98, colors.flash, 1.9, a);
    g.strokeArc(c.x, c.y, r * .72, 3.65, 4.51, '#ffffff', 2, a);
  }

  function bubbled(g, p, q, a, colors) {
    const r = (4 + p.jitter * 7) * (.65 + .54 * unit(4 * p.t));
    const c = at(p, (noise(p.id + 66) - .5) * (1.6 + 2.1 * p.t) + p.spin * p.t);
    c.y -= p.t ** 2 * (23 + 18 * p.jitter);
    const pop = (p.t - .44 - .4 * noise(p.id + 32)) * 6;
    if (pop < 1) bubble(g, c, r, colors, a, pop);
    if (p.id % 2) dot(g, at(q, 1.4 - p.jitter * 2.8), 1.7, colors.rim, a);
  }

  function tile(g, c, angle, r, color, a) {
    const u = Math.cos(angle) * r, v = Math.sin(angle) * r, { x, y } = c;
    g.fillQuad(x - u + v, y - v - u, x + u + v, y + v - u, x + u - v, y + v + u,
      x - u - v, y - v + u, color, a);
    g.strokeLine(x - u + v, y - v - u, x + u + v, y + v - u, '#fffadf', 1.6, a * .75);
  }

  function mosaic(g, p, q, a, colors) {
    const peel = unit((p.t - .33) * 2.1);
    band(g, p, q, -1.21, 1.21, colors.grout, a * (1 - peel));
    const spacing = Math.min(11, Math.hypot(q.x - p.x, q.y - p.y), p.w * .8);
    for (let j = -1; j <= 1; j++) {
      const id = p.id * 3 + j, roll = noise(id + 45) - .5;
      const offset = j * (.8 + peel * 1.33) + peel * (roll * 3 + p.spin);
      const c = at(p, offset);
      c.x += (q.x - p.x) * (.5 + peel * roll);
      c.y += (q.y - p.y) * (.5 + peel * roll);
      const angle = Math.atan2(-p.nx, p.ny) + peel * roll * 7;
      tile(g, c, angle, spacing * .44, colors.tiles[Math.floor(noise(id) * 6)], a);
    }
  }

  function quartzPoint(g, c, angle, h, colors, a) {
    // Two long faces meet under a pyramidal cap.
    const u = Math.cos(angle) * h, v = Math.sin(angle) * h;
    const w = -.22 * v, z = .22 * u, { x, y } = c;
    const X = x + u * .72, Y = y + v * .72;
    g.fillQuad(x - w, y - z, X - w, Y - z, X, Y, x, y, colors.base, a, colors.face);
    g.fillQuad(x, y, X, Y, X + w, Y + z, x + w, y + z, colors.face, a, colors.point);
    g.fillTriangle(X - w, Y - z, X + w, Y + z, x + u, y + v, colors.point, a);
    g.strokeLine(X + w, Y + z, x + u, y + v, '#ffffff', 1.6, a);
  }

  function quartz(g, p, q, a, colors) {
    const side = p.id % 2 ? 1 : -1;
    const growth = (.48 + .52 * unit(p.t * 4.7)) * (1 - unit((p.t - .6) * 2.5));
    const angle = Math.atan2(p.nx, -p.ny) - side * (.4 + .79 * p.jitter) + p.spin * .21;
    const h = (15 + p.jitter * 15) * growth;
    const c = at(q, -side * .28);
    quartzPoint(g, c, angle - side * .45, h * .65, colors, a);
    quartzPoint(g, c, angle, h, colors, a);
    if (p.id % 4 === 0) {
      const tip = { x: c.x + h * Math.cos(angle), y: c.y + h * Math.sin(angle) };
      star(g, tip, 6.5 * Math.abs(Math.sin(p.t * 9)), a);
    }
  }

  const painters = {
    lava, circuitry, liquid, kintsugi, starfield,
    metallic, glossy, iridescent, crystalline, pearlescent,
    marble, velvet, frosted, terrazzo, crackle,
    holographic, woodgrain, plush, lacquered, damascus,
    opalescent, satin, leather, denim, 'carbon-fiber': carbonFiber,
    'hammered-metal': hammeredMetal, granite, sandstone, obsidian, bubbled, mosaic, quartz
  };

  function drawHit(g, hit, key, opacity, colors) {
    const t = hit.age / .32, a = (1 - t) * opacity;
    for (let i = 0; i < 6; i++) {
      const angle = hit.angle + (i % 2 ? 1 : -1) * (1.22 + .23 * (i >> 1));
      const dx = Math.cos(angle), dy = Math.sin(angle);
      const d = 5 + (1 - (1 - t) ** 2) * (13 + 22 * hit.power + noise(i + 2) * 19);
      const tip = { x: hit.x + dx * d, y: hit.y + dy * d };
      if (key === 'hammered-metal') {
        if (!i) g.strokeArc(hit.x, hit.y, d, 0, Math.PI * 2, colors.rim, 3.4, a);
        spark(g, tip, dx, dy, 19, 2.4, '#ffbd53', a);
      } else if (key === 'granite') {
        chip(g, tip, angle + t * 4, 6 + i * .6, i % 2 ? colors.rock : colors.feldspar, a);
        dot(g, tip, 1.9, colors.mica, a);
      } else if (key === 'sandstone') {
        dot(g, tip, 7 + t * 8, colors.sand, a * .27);
        for (let j = 0; j < 4; j++) {
          const drift = (noise(4 * i + j) - .5) * 22;
          g.fillCircle(tip.x - dy * drift - j * dx * 4, tip.y + dx * drift - j * dy * 4, 2, colors.dust, a);
        }
      } else if (key === 'obsidian') glassBlade(g, tip, angle + t * 3, 16, colors, a);
      else if (key === 'bubbled') bubble(g, tip, 4 + i, colors, a, unit((t - .45 - i * .05) * 4));
      else if (key === 'mosaic') tile(g, tip, angle + t * 5, 5.6, colors.tiles[i], a);
      else if (key === 'quartz') quartzPoint(g, tip, angle, 14 + i, colors, a);
      else if (key === 'opalescent') {
        opalFire(g, tip, 6 + i, colors.fire[i % 4], a);
      } else if (key === 'satin' || key === 'denim') {
        const silk = key === 'satin';
        const bend = Math.sin(t * 7 + i * 1.65) * 7;
        const mid = { x: tip.x - 9 * dx - bend * dy, y: tip.y - 9 * dy + bend * dx };
        g.strokePath([
          { x: tip.x - dx * 19, y: tip.y - dy * 19, color: silk ? colors.silk : colors.weft, width: silk ? 5 : 2.4, alpha: a },
          { ...mid, color: silk ? colors.silk : colors.weft, width: silk ? 4 : 2, alpha: a },
          { ...tip, color: silk ? colors.light : colors.fringe, width: silk ? 3.5 : 1.5, alpha: a }
        ]);
      } else if (key === 'leather') {
        chip(g, tip, angle + t * 4, 6, colors.hide, a);
        g.strokeLine(tip.x - dx * 4, tip.y - dy * 4, tip.x + dx * 4, tip.y + dy * 4, colors.thread, 1.8, a);
      } else if (key === 'carbon-fiber') {
        const u = dx * 8, v = dy * 8, { x, y } = tip;
        g.fillQuad(x - u, y - v, x - v * .5, y + u * .5, x + u, y + v, x + v * .5, y - u * .5, colors.tow, a, colors.sheen);
      } else if (key === 'holographic') {
        const side = colors.facets[i];
        spark(g, tip, dx, dy, 13, 5, side, a);
        g.strokeLine(tip.x - dy * 6, tip.y + dx * 6, tip.x + dy * 6, tip.y - dx * 6, '#f2fcff', 1.4, a);
      } else if (key === 'woodgrain') splinter(g, tip, Math.cos(angle + t * 3), Math.sin(angle + t * 3), 8, colors, a);
      else if (key === 'plush') puff(g, tip, 5 + i * .72, angle + t * 2, colors, a);
      else if (key === 'lacquered') {
        spark(g, tip, dx, dy, 17, 3.5, colors.polish, a);
        dot(g, tip, 4, colors.polish, a);
        g.fillCircle(tip.x - 1, tip.y - 1, 1.45, '#fff2d5', a);
      } else if (key === 'damascus') {
        spark(g, tip, dx, dy, 15, 2, colors.silver, a);
        if (i % 2) star(g, tip, 6, a);
      } else if (key === 'marble') {
        chip(g, tip, angle + t, 6.5, colors.stone, a);
        g.strokeLine(tip.x - dx * 4, tip.y - dy * 4, tip.x + dx * 4, tip.y + dy * 4, colors.vein, 1.4, a);
      } else if (key === 'velvet') {
        dot(g, tip, 10, colors.pile, a * .36);
        spark(g, tip, dx, dy, 15, 1.9, colors.nap, a * .84);
      } else if (key === 'frosted') frostBranch(g, tip, dx, dy, 11, a, colors);
      else if (key === 'terrazzo') chip(g, tip, angle + t * 5, 6.8, colors.chips[i], a);
      else if (key === 'crackle') {
        const bend = { x: (hit.x + tip.x) / 2 - dy * 6, y: (hit.y + tip.y) / 2 + dx * 6 };
        fracture(g, hit, bend, a, colors);
        trace(g, 'tip', bend, tip, colors.tip, 1.8, a);
      } else if (key === 'metallic') spark(g, tip, dx, dy, 21 * (1 - t), 2, colors.spark, a);
      else if (key === 'glossy') {
        if (i % 2 === 0) star(g, tip, (1 - t) * 9, a);
        else line(g, hit, tip, colors.rim, 2.6, a);
      } else if (key === 'iridescent') spark(g, tip, dx, dy, 16, 3.6, colors.spectrum[i * 8], a);
      else if (key === 'crystalline') prism(g, tip, dx, dy, 7 + i, 4, colors, a);
      else if (key === 'pearlescent') pearl(g, tip, 3.5 + i * .84, a, colors);
      else if (key === 'liquid') droplet(g, tip, 2 + i * .63, a, colors);
      else if (key === 'starfield') star(g, tip, 4 + i * .68, a);
      else if (key === 'circuitry') {
        dot(g, tip, 4.8, colors.node, a);
        dot(g, tip, 2.5, '#0a3745', a);
      } else if (key === 'kintsugi') {
        const r = 3.8;
        g.fillQuad(tip.x - r, tip.y, tip.x, tip.y - r, tip.x + r, tip.y, tip.x, tip.y + r * 1.6, '#ffdb69', a);
      } else {
        g.strokeLine(tip.x - dx * 10, tip.y - dy * 10, tip.x, tip.y, colors.flow, 3.5, a);
        dot(g, tip, 2.6, '#fff588', a);
      }
    }
  }

  const section = 6, overlap = 2;

  // Extend each end two samples into its neighbour. Narrow the silhouette
  // before fading the detail, so the two finishes interleave at full colour.
  function taperedPoint(out, point, offset) {
    Object.assign(out, point);
    const edge = Math.min(offset, section - offset);
    const t = unit((overlap + .5 - edge) / (2 * overlap + .5));
    const taper = t * t * (3 - 2 * t);
    const shift = (offset < section / 2 ? 1 : -1) * point.spin * point.w * taper * .54;
    out.x += point.nx * shift;
    out.y += point.ny * shift;
    out.taper = taper;
    // Leather measures stitches in widths and band() uses an opacity ratio.
    out.w *= 1 - .97 * taper;
    out.opacity *= Math.max(.001, 1 - taper ** 3);
    return out;
  }

  function drawWake(g, wake) {
    const { points, materials, colors } = wake;
    if (points.length < 2) return;
    if (materials.length === 1) {
      const key = materials[0];
      for (let i = 1; i < points.length; i++) {
        const p = points[i - 1];
        if (p.opacity >= .02) painters[key](g, p, points[i], p.opacity, colors[key]);
      }
      finishPaths(g);
      return;
    }
    const first = points[0].id;
    const scratch = [{}, {}];
    // Anchor sections to recorded ids, even as old points leave the tail.
    // Finish each set of rails before drawing the overlapping material.
    const last = points.at(-1).id;
    for (let run = Math.floor((first - overlap) / section); run * section < last + overlap; run++) {
      const start = run * section - first;
      const from = Math.max(0, start - overlap);
      const to = Math.min(points.length - 1, start + section + overlap);
      const key = materials[run % materials.length];
      let p = taperedPoint(scratch[from % 2], points[from], from - start);
      for (let i = from + 1; i <= to; i++) {
        const q = taperedPoint(scratch[i % 2], points[i], i - start);
        g.fadeTip = i === start + section + overlap;
        if (points[i - 1].opacity >= .02) painters[key](g, p, q, p.opacity, colors[key]);
        p = q;
      }
      finishPaths(g);
    }
    g.fadeTip = false;
  }

  function draw(emitters, gpu, ctx) {
    let active = 0;
    for (const { wake } of emitters) if (wake && (wake.points.length || wake.hits.length)) active++;
    if (!active) return;
    if (gpu) gpu.pushTransform();
    else ctx.save();
    (gpu || ctx).scale(brushScale, brushScale);
    const g = Object.create(gpu ? gpu.materialBrush : canvasBrush(ctx));
    g.paths = new Map();
    const crowd = Math.min(1, Math.sqrt(5 / active));
    for (const { wake } of emitters) {
      if (!wake) continue;
      const { materials, points } = wake;
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        // Fade earlier without speeding up folds, pulses or particle motion.
        p.t = unit(p.age / animationPeriod);
        p.w = p.width * (1 - .61 * p.t);
        const age = unit(p.age / lifetime);
        p.opacity = .8 * crowd * p.power * (1 - age ** 1.65) * Math.min(1, (i + 1) / 3);
      }
      drawWake(g, wake);
      for (const hit of wake.hits) {
        drawHit(g, hit, materials[0], .85 * crowd, wake.colors[materials[0]]);
        finishPaths(g);
      }
    }
    if (gpu) gpu.popTransform();
    else ctx.restore();
  }

  const api = { create, reset, advance, record, impact, draw };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ububallMaterialTrails = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
