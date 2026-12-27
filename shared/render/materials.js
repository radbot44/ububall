/* SVG <defs> material shaders, pattern tile baking, and bevel/stitch edge finishes. */
'use strict';
const {
  NS, fmt, fmt2, getAttr, tagOf, makeRng, parseHexRgb, deepFreeze, EDGE_FINISHES,
  getLiquidTones, getLiquidShades, getMatteData, getMetallicData, getSatinData,
  getCarbonData, getMarbleData, getCrystallineData, getMosaicData, getCrackleData,
  getLavaData, getCircuitryData, getKintsugiData, getPlushData, getSandstoneData,
  getGraniteData, getTerrazzoData, getLeatherData, getWoodgrainData, getBubbledData,
  getObsidianData, getQuartzData, getFrostedData, getDenimData, getHammeredDentPaths,
  getStarfieldData, getSandstoneEdgeData
} = require('./generators.js');

function createMaterialPainter(rawEnv = globalThis) {
  const env = rawEnv === globalThis ? globalThis : new Proxy(rawEnv, { get: (t, k) => k in t ? t[k] : globalThis[k] });
  let liquidTileDataUrl = null;
function prepareLiquidTile() {
  if (liquidTileDataUrl) return liquidTileDataUrl;
  if (typeof env.document === 'undefined' || typeof env.document.createElement !== 'function') return null;
  try {
    const canvas = env.document.createElement('canvas');
    canvas.width = canvas.height = 360;
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx || typeof ctx.createImageData !== 'function') return null;
    const tones = getLiquidTones();
    const premulW = new Float32Array(360 * 360);
    const premulA = new Float32Array(360 * 360);
    for (let gy = 0; gy < 180; gy++) {
      const rowOff = gy * 180, y0 = gy * 2 * 360, y1 = y0 + 360;
      for (let gx = 0; gx < 180; gx++) {
        const t = tones[rowOff + gx];
        const a = t < 9 ? (9 - t) * .025 : (t > 9 ? (t - 9) * .035 : 0);
        const w = t > 9 ? a : 0;
        const x0 = gx * 2;
        premulW[y0 + x0] = premulW[y0 + x0 + 1] = premulW[y1 + x0] = premulW[y1 + x0 + 1] = w;
        premulA[y0 + x0] = premulA[y0 + x0 + 1] = premulA[y1 + x0] = premulA[y1 + x0 + 1] = a;
      }
    }
    // Separable 3-tap Gaussian matching feGaussianBlur stdDeviation="0.35" (w1 = exp(-1/(2*.35^2))).
    const w0 = 0.96734, w1 = 0.01633;
    const tmpW = new Float32Array(360 * 360);
    const tmpA = new Float32Array(360 * 360);
    for (let y = 0; y < 360; y++) {
      const r = y * 360;
      for (let x = 0; x < 360; x++) {
        const xl = x > 0 ? x - 1 : 0, xr = x < 359 ? x + 1 : 359;
        tmpW[r + x] = premulW[r + xl] * w1 + premulW[r + x] * w0 + premulW[r + xr] * w1;
        tmpA[r + x] = premulA[r + xl] * w1 + premulA[r + x] * w0 + premulA[r + xr] * w1;
      }
    }
    const imgData = ctx.createImageData(360, 360);
    const out = imgData.data;
    for (let y = 0; y < 360; y++) {
      const ym = (y > 0 ? y - 1 : 0) * 360, yc = y * 360, yp = (y < 359 ? y + 1 : 359) * 360;
      for (let x = 0; x < 360; x++) {
        const pw = tmpW[ym + x] * w1 + tmpW[yc + x] * w0 + tmpW[yp + x] * w1;
        const pa = Math.min(1, tmpA[ym + x] * w1 + tmpA[yc + x] * w0 + tmpA[yp + x] * w1);
        const idx = (yc + x) * 4;
        if (pa > 1e-5) {
          const c = Math.max(0, Math.min(255, Math.round(255 * pw / pa)));
          out[idx] = out[idx + 1] = out[idx + 2] = c;
          out[idx + 3] = Math.round(255 * pa);
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
    liquidTileDataUrl = canvas.toDataURL('image/png');
  } catch {}
  return liquidTileDataUrl;
}

function svgNode(tag, attrs = {}) {
  const element = env.document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  return element;
}

// Precomputed procedural material caches (lazy-evaluated once per session, 100% deterministic).
// Full 720x720 variants serve landscape card stripes; disc-culled variants trim invisible
// offscreen geometry outside r=194 for circular ubus while keeping exact PRNG state.

const bakedTiles = new Map();
function bakePatternTile(key, width, height, populate, onReady) {
  let state = bakedTiles.get(key);
  if (state?.url) {
    if (onReady) onReady(state.url);
    return state.url;
  }
  if (typeof env.Image === 'undefined' || typeof env.XMLSerializer === 'undefined' || typeof env.document === 'undefined' || typeof env.document.createElement !== 'function') return null;
  if (state) {
    if (onReady) state.waiters.push(onReady);
    return null;
  }
  state = { url: null, waiters: onReady ? [onReady] : [] };
  bakedTiles.set(key, state);
  try {
    const pw = width * 2, ph = height * 2;
    const mini = svgNode('svg', { xmlns: NS, viewBox: `0 0 ${width} ${height}`, width: pw, height: ph });
    const localDefs = svgNode('defs');
    mini.append(localDefs);
    populate(mini, localDefs);
    const href = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new env.XMLSerializer().serializeToString(mini));
    const source = new env.Image();
    source.onload = () => {
      try {
        const canvas = env.document.createElement('canvas');
        canvas.width = pw; canvas.height = ph;
        const context = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
        if (context) {
          context.drawImage(source, 0, 0, pw, ph);
          state.url = canvas.toDataURL('image/png');
          for (const fn of state.waiters) fn(state.url);
        } else {
          bakedTiles.delete(key);
        }
      } catch {
        bakedTiles.delete(key);
      }
      state.waiters.length = 0;
    };
    source.onerror = () => { bakedTiles.delete(key); };
    source.src = href;
  } catch {
    bakedTiles.delete(key);
  }
  return state.url;
}
function attachBakedPattern(defs, patternId, cacheKey, width, height, populate) {
  const pat = svgNode('pattern', { id: patternId, patternUnits: 'userSpaceOnUse', width, height });
  const url = bakePatternTile(cacheKey, width, height, populate, readyUrl => {
    if (typeof pat.replaceChildren === 'function') {
      pat.replaceChildren(svgNode('image', { width, height, href: readyUrl }));
    }
  });
  if (url) pat.append(svgNode('image', { width, height, href: url }));
  else populate(pat, defs);
  defs.append(pat);
  return pat;
}

const staticSparkleCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
function sparkleStarPath(x, y, r) {
  return `M${fmt(x - r)} ${fmt(y)}l${fmt2(r * .8)} ${fmt2(-r * .2)}l${fmt2(r * .2)} ${fmt2(-r)}l${fmt2(r * .2)} ${fmt2(r)}l${fmt2(r * .8)} ${fmt2(r * .2)}l${fmt2(-r * .8)} ${fmt2(r * .2)}l${fmt2(-r * .2)} ${fmt2(r)}l${fmt2(-r * .2)} ${fmt2(-r)}Z`;
}

function material(defs, attribute, id, effects, { cx = 180, cy = 180, circles, mouth, pack = false, passes, intersects } = {}, revealPart) {
  // Card reveals follow the actual paths, including nested eye and tile transforms.
  function trace(node) { revealPart?.paths.push(node); return node; }
  // Packs share the face center, but their corners reach r=255. Keep the full
  // field and procedural details for them and for landscape card stripes.
  const isUbu = !pack && cx === 180 && cy === 180;
  const box = isUbu ? (effects ? { x: -24, y: -24, width: 408, height: 408 } : { x: 0, y: 0, width: 360, height: 360 })
    : { x: -180, y: -180, width: 720, height: 720 };
  const matAngle = Number.isFinite(attribute?.angle) ? attribute.angle : 0;
  const rotate = `rotate(${matAngle} ${cx} ${cy})`;
  // One global material field: every detail rotates about the outer-circle center.
  const pattern = svgNode('pattern', { id, patternUnits: 'userSpaceOnUse', x: cx - 360, y: cy - 360,
    width: 720, height: 720, viewBox: '-180 -180 720 720', patternTransform: rotate });
  const cover = fill => { const rect = svgNode('rect', { ...box, fill }); pattern.append(rect); return rect; };
  // Place a detail under each moving eye or the mouth in unrotated pattern space.
  // Only the anchors are counter-rotated. The artwork still turns with the global field.
  function detailAnchors() {
    const angle = matAngle * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
    function anchor(x, y, r) {
      const dx = x - cx, dy = y - cy;
      return { x: cx + c * dx + s * dy, y: cy - s * dx + c * dy, r };
    }
    return mouth ? [anchor(mouth.x, mouth.y)] : circles.map(circle =>
      anchor(+getAttr(circle, 'cx'), +getAttr(circle, 'cy'), +getAttr(circle, 'r')));
  }
  // Keep the two samples separate even when the gaze brings the eyes close together.
  function paintEyes(draw) {
    const anchors = detailAnchors();
    const clip = svgNode('clipPath', { id: id + '-eye' });
    clip.append(svgNode('circle', { r: anchors[0].r }));
    defs.append(clip);
    anchors.forEach(({ x, y, r }, side) => {
      const eye = svgNode('g', { transform: `translate(${x} ${y})`, 'clip-path': `url(#${id}-eye)` });
      draw(eye, side, r);
      pattern.append(eye);
    });
  }
  // Crop different parts of one continuous pattern. Each selected point lies
  // on a large feature so neither moving eye nor a narrow mouth lands in a gap.
  function detailSamples(field, left, right, lips, eyeScale) {
    if (!circles && !mouth) {
      pattern.append(field);
      return;
    }
    defs.append(field);
    function sample(target, [x, y], scale, origin = '') {
      // The reveal lights need the same crop as the underlying material.
      if (revealPart) revealPart.samples.push({ x, y, scale });
      target.append(svgNode('use', { href: '#' + getAttr(field, 'id'),
        transform: `${origin}scale(${scale}) translate(${-x} ${-y})` }));
    }
    if (circles) paintEyes((eye, side) => sample(eye, side ? right : left, eyeScale));
    else {
      const { x, y } = detailAnchors()[0];
      sample(pattern, lips, .85, `translate(${x} ${y}) `);
    }
  }
  const rgb = parseHexRgb(attribute?.hex);
  const brightness = (rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722) / 255;
  const dark = brightness < .25;
  function animate(effect) { if (effects) (effects.idle ||= []).push(effect); }
  function sparkle(points, strength = 1, target = pattern, opacity = .3) {
    if (!effects) {
      let joined = staticSparkleCache?.get(points);
      if (joined === undefined) {
        joined = points.map(([x, y, r]) => sparkleStarPath(x, y, r)).join('');
        staticSparkleCache?.set(points, joined);
      }
      if (joined) target.append(svgNode('path', { d: joined, fill: '#fff', opacity, 'data-sparkle': '' }));
      return;
    }
    // Stars in a phase share one fill and opacity. Keep each phase's original index
    // even when a small eye or mouth has fewer than six highlights.
    const phases = Array(6).fill('');
    points.forEach(([x, y, r], i) => { phases[i % phases.length] += sparkleStarPath(x, y, r); });
    const groups = phases.slice(0, points.length).map(d => svgNode('path', { d, fill: '#fff', opacity, 'data-sparkle': '' }));
    target.append(...groups);
    animate((x, y, time) => groups.forEach((g, i) => {
      const twinkle = Math.max(0, Math.sin(time * (.65 + i * .09) + i * 2.1)) ** 12;
      const glint = Math.max(0, Math.sin(x * 3 + y * 2 + i * 1.7)) ** 18;
      g.setAttribute('opacity', Math.min(1, opacity - .18 + strength * (.72 * twinkle + .55 * glint)));
    }));
  }

  function lightFill(name, stops, radial, attrs, strength) {
    const key = id + '-' + name;
    const gradient = svgNode(radial ? 'radialGradient' : 'linearGradient', {
      id: key, gradientUnits: 'userSpaceOnUse',
      ...(radial ? { cx: 105, cy: 90, r: 265 } : { x1: 0, y1: 0, x2: 360, y2: 0 }), ...attrs
    });
    for (const [offset, color, opacity] of stops) gradient.append(svgNode('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }));
    if (effects && attribute.texture !== 'starfield') {
      const base = attrs.gradientTransform || '';
      const radians = matAngle * Math.PI / 180;
      effects.push((x, y) => {
        const dx = (x * Math.cos(radians) + y * Math.sin(radians)) * strength;
        const dy = (-x * Math.sin(radians) + y * Math.cos(radians)) * strength;
        gradient.setAttribute('gradientTransform', `translate(${dx} ${dy}) ${base}`);
      });
    }
    defs.append(gradient);
    return `url(#${key})`;
  }
  function lighting(name, stops, radial = false, attrs = {}) {
    const fill = lightFill(name, stops, radial, attrs, attribute.texture === 'matte' ? 15 : 65);
    // A moving gradient in the same pattern invalidates even the static turbulence,
    // displacement and blur passes. Keep the original tile mapping and paint order.
    if (passes && attribute.texture !== 'starfield') {
      const side = pattern.firstChild ? 'above' : 'below';
      if (!passes[side]) {
        const light = passes[side] = pattern.cloneNode(false);
        light.id = id + '-' + side;
        defs.append(light);
      }
      passes[side].append(svgNode('rect', { ...box, fill }));
    } else cover(fill);
  }
  // Fixed procedural detail never consumes DNA or the naming stream.
  if (attribute.texture === 'metallic') {
    if (circles) {
      // Broad highlights with a sharp leading edge survive downsampling to a few pixels.
      const bands = [[0, '#000', .45], [.22, '#000', .84], [.27, '#fff', 1], [.35, '#fff', .82],
        [.46, '#fff', .12], [.51, '#000', .48], [.64, '#000', .84], [.72, '#fff', .88],
        [.8, '#fff', .43], [.91, '#000', .28], [1, '#000', .58]];
      const reflection = lightFill('reflection', bands, false, { x1: -1.25, y1: 0, x2: 1.25, y2: 0 }, .14);
      paintEyes((eye, side, r) => eye.append(svgNode('rect', { x: -2, y: -2, width: 4, height: 4,
        fill: reflection, transform: `scale(${r}) translate(${side ? .17 : -.18} 0)` })));
    } else {
      lighting('reflection', [[0, '#000', .58], [.12, '#fff', .18], [.27, '#000', .4],
        [.36, '#000', .62], [.405, '#fff', .85], [.44, '#fff', .38], [.51, '#000', .18],
        [.64, '#000', .52], [.72, '#fff', .58], [.77, '#fff', .12], [1, '#000', .4]]);
    }
    const brush = svgNode('pattern', { id: id + '-brush', patternUnits: 'userSpaceOnUse', width: 72, height: 72 });
    for (const g of getMetallicData()) {
      brush.append(svgNode('path', { d: g.d, stroke: g.color, 'stroke-width': g.width, opacity: circles ? g.opacity * 2 : g.opacity }));
    }
    defs.append(brush); cover(`url(#${id}-brush)`);
  } else if (attribute.texture === 'glossy') {
    if (circles || mouth) {
      // Work in radii so the highlight reaches the exposed iris as well as a small pupil.
      const shade = lightFill('depth', [[0, '#fff', .33], [.37, '#fff', .04], [.5, '#000', .04],
        [.84, '#000', .54], [1, '#000', .62]], true, { cx: -.28, cy: -.48, r: 1.62 }, .14);
      const shine = lightFill('glint', [[0, '#fff', .98], [.31, '#fff', .92], [.57, '#fff', .53],
        [.8, '#fff', .14], [1, '#fff', 0]], true, { cx: 0, cy: 0, r: 1 }, .28);
      function gloss(target, side, r, x = 0, y = 0) {
        const surface = svgNode('g', { transform: `translate(${x} ${y}) scale(${r})` });
        const reflection = mouth ? 'translate(-.22 -.12) rotate(-12) scale(.98 .34)'
          : side ? 'translate(-.12 -.57) rotate(-9) scale(.76 .39)'
            : 'translate(-.44 -.33) rotate(-35) scale(.65 .48)';
        surface.append(svgNode('rect', { x: -4, y: -4, width: 8, height: 8, fill: shade, opacity: mouth ? .64 : 1 }),
          svgNode('circle', { r: 1.4, fill: shine, transform: reflection, opacity: mouth ? .85 : 1 }));
        target.append(surface);
      }
      if (circles) paintEyes(gloss);
      else {
        const { x, y } = detailAnchors()[0];
        gloss(pattern, 0, Math.max(mouth.height, mouth.width * .35), x, y);
      }
    } else {
      lighting('depth', [[0, '#fff', .16], [.3, '#fff', .02], [.7, '#000', .18], [1, '#000', .5]], true);
      lighting('softbox', [[0, '#fff', 0], [.17, '#fff', 0], [.25, '#fff', .12],
        [.30, '#fff', .58], [.34, '#fff', .7], [.38, '#fff', .25], [.46, '#fff', 0], [1, '#fff', 0]]);
      lighting('glint', [[0, '#fff', .85], [.24, '#fff', .48], [.65, '#fff', .08], [1, '#fff', 0]], true,
        { cx: 100, cy: 76, r: 58, gradientTransform: 'translate(0 38) scale(1 .5)' });
      lighting('edge', [[0, '#fff', 0], [.81, '#fff', 0], [.87, '#fff', .2], [.9, '#fff', 0], [1, '#fff', 0]]);
    }
  } else if (attribute.texture === 'iridescent') {
    lighting('oil-depth', [[0, '#fff', .12], [.45, '#000', .06], [1, '#000', .38]], true);
    // Broad thin-film color bands curve across the surface, retaining the base color beneath.
    const spectrum = [[0, '#8b5cff', .12], [.18, '#735dff', .48], [.3, '#ed61d3', .46],
      [.41, '#ffb66d', .35], [.5, '#e9ef92', .27], [.59, '#69edca', .43],
      [.7, '#49cfea', .5], [.82, '#7272f5', .44], [.94, '#de68ce', .35], [1, '#905cff', .2]];
    const sheen = [[0, '#fff', 0], [.22, '#fff', 0], [.32, '#dcfaff', .12],
      [.37, '#fff', .52], [.4, '#ffe9fa', .21], [.49, '#fff', 0], [1, '#fff', 0]];
    if (circles || mouth) {
      const colours = spectrum.map(([stop, colour, opacity]) => [stop, colour, opacity * (circles ? 1.78 : 1.3)]);
      const film = lightFill('interference', colours, true, { cx: 0, cy: 0, r: 4.6,
        gradientTransform: 'skewX(-18)' }, .22);
      const glint = lightFill('oil-sheen', sheen, false, { x1: -1.7, y1: 0, x2: 1.7, y2: 0 }, .25);
      function oil(target, side, r, x = 0, y = 0) {
        const surface = svgNode('g', { transform: `translate(${x} ${y}) scale(${r})` });
        const bounds = { x: -5, y: -5, width: 10, height: 10 };
        surface.append(svgNode('rect', { ...bounds, fill: film, transform: side ? 'translate(-.42 -2.36)' : 'translate(-1.26 -1.08)' }),
          svgNode('rect', { ...bounds, fill: glint, opacity: .65, transform: side ? 'translate(.68 0)' : '' }));
        target.append(surface);
      }
      if (circles) paintEyes(oil);
      else {
        const { x, y } = detailAnchors()[0];
        oil(pattern, 0, Math.max(mouth.width * .36, mouth.height * .88), x, y);
      }
    } else {
      lighting('interference', spectrum, true, { cx: 70, cy: 70, r: 330, gradientTransform: 'translate(-20 25) skewX(-18)' });
      lighting('oil-sheen', sheen);
    }
  } else if (attribute.texture === 'pearlescent') {
    // A warm translucent centre, a cool rim and a curved reflection in the nacre.
    const nacre = lightFill('nacre', [[0, '#fff3cc', .47], [.4, '#ffcbcb', .34],
      [.66, '#aab8ff', .27], [.85, '#474276', .48], [1, '#bbf9ff', .57]], true,
      { cx: 0, cy: 0, r: 1.04 }, .065);
    const sheen = lightFill('pearl-sheen', [[0, '#fff', .98], [.21, '#fffaf3', .86],
      [.45, '#ffe2ee', .45], [.75, '#fff8e8', .12], [1, '#fff', 0]], true,
      { cx: -.47, cy: -.43, r: .86 }, .22);
    const crescent = lightFill('pearl-arc', [[0, '#fff', 0], [.7, '#baffff', 0],
      [.88, '#baffff', .41], [.94, '#fff6e3', .86], [1, '#ffd5ea', 0]], true,
      { cx: -.21, cy: -.28, r: 1.22 }, .09);
    function pearl(target, side, r, x = 0, y = 0) {
      const surface = svgNode('g', { transform: `translate(${x} ${y}) scale(${r}) rotate(${side ? 32 : 0})` });
      const bounds = { x: -4, y: -4, width: 8, height: 8 };
      surface.append(svgNode('rect', { ...bounds, fill: nacre }),
        svgNode('rect', { ...bounds, fill: sheen }),
        svgNode('rect', { ...bounds, fill: crescent, opacity: circles ? 1 : .67 }));
      target.append(surface);
    }
    if (circles) paintEyes(pearl);
    else if (mouth) {
      const { x, y } = detailAnchors()[0];
      pearl(pattern, 0, Math.max(mouth.width * .56, mouth.height), x, y);
    } else pearl(pattern, 0, isUbu ? 176 : 320, cx, cy);
  } else if (attribute.texture === 'damascus') {
    // Polished etched alloys: quantized turbulent bands with steel luster.
    const etch = svgNode('filter', { id: id + '-etch', filterUnits: 'userSpaceOnUse',
      ...box, 'color-interpolation-filters': 'sRGB' });
    etch.append(svgNode('feTurbulence', { type: 'fractalNoise', baseFrequency: '.009 .023',
      numOctaves: circles ? 2 : 4, seed: 173, result: 'folds' }),
      svgNode('feColorMatrix', { type: 'matrix', values: '1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1' }));
    const bands = svgNode('feComponentTransfer');
    const levels = Array.from({ length: 48 }, (_, i) => i % 4 < 2 ? .06 : .94).join(' ');
    for (const channel of ['R', 'G', 'B']) bands.append(svgNode('feFunc' + channel, { type: 'discrete', tableValues: levels }));
    bands.append(svgNode('feFuncA', { type: 'linear', slope: circles ? .57 : .42 }));
    etch.append(bands); defs.append(etch);
    const steel = svgNode('rect', { id: id + '-steel', ...box, filter: `url(#${id}-etch)` });
    if (revealPart) revealPart.detailId = id + '-steel';
    if (circles) detailSamples(steel, [125, 157], [211, 188], [180, 180], .83);
    else pattern.append(steel);
    lighting('steel-flat', [[0, '#fff', .08], [.5, '#fff', .02], [1, '#000', .08]], true);
    lighting('steel-polish', [[0, '#fff', 0], [.2, '#fff', .02], [.36, '#fff', .18],
      [.43, '#fff', .32], [.51, '#fff', .12], [.66, '#fff', 0], [1, '#fff', 0]]);
  } else if (attribute.texture === 'marble') {
    lighting('stone-depth', [[0, '#fff', .24], [.5, '#fff', .04], [1, '#000', .18]], true);
    const cloud = svgNode('filter', { id: id + '-mineral', filterUnits: 'userSpaceOnUse', ...box });
    cloud.append(svgNode('feTurbulence', { type: 'fractalNoise', baseFrequency: '.012 .025', numOctaves: 3, seed: 41 }),
      svgNode('feColorMatrix', { type: 'saturate', values: 0 }));
    defs.append(cloud);
    pattern.append(svgNode('rect', { ...box, filter: `url(#${id}-mineral)`, opacity: .29 }));
    const data = getMarbleData(isUbu);
    const grain = svgNode('filter', { id: id + '-grain', filterUnits: 'userSpaceOnUse', ...box });
    grain.append(
      svgNode('feTurbulence', { type: 'fractalNoise', baseFrequency: '.048 .073', numOctaves: 3, seed: 9, result: 'grain' }),
      svgNode('feDisplacementMap', { in: 'SourceGraphic', in2: 'grain', scale: 11, xChannelSelector: 'R', yChannelSelector: 'G', result: 'stone' }),
      svgNode('feGaussianBlur', { in: 'stone', stdDeviation: 8, result: 'haze' }),
      svgNode('feComposite', { in: 'stone', in2: 'haze', operator: 'over' })
    );
    defs.append(grain);
    const veins = svgNode('g', { id: id + '-veins', filter: `url(#${id}-grain)`, 'stroke-linejoin': 'round' });
    const mineral = brightness > .68 ? '#352d42' : '#fff8ef';
    veins.append(
      svgNode('path', { d: data.branches, fill: 'none', stroke: mineral, 'stroke-width': circles ? 4.2 : 1.65, opacity: circles ? .65 : .48 }),
      svgNode('path', { d: data.veins, fill: mineral, stroke: mineral, 'stroke-width': circles ? 2.8 : .5, opacity: circles ? .94 : dark ? .52 : .65 })
    );
    detailSamples(veins, [157, 180], [229, 176], [159, 200], .66);
    lighting('stone-polish', [[0, '#fff', .25], [.35, '#fff', .08], [1, '#fff', 0]], true,
      { cx: 95, cy: 70, r: 210 });
  } else if (attribute.texture === 'lacquered') {
    lighting('lacquer-depth', [[0, '#fff', .06], [.35, '#000', .08], [.7, '#000', .32], [1, '#000', .62]], true);
    if (circles || mouth) {
      // A crisp strip and a softer reflected edge move together across the coat.
      const reflection = lightFill('lacquer-reflection', [[0, '#000', mouth ? .2 : .48], [.21, '#000', .08],
        [.28, '#fff', .12], [.305, '#fff', .97], [.41, '#fff', .83], [.428, '#fff', .09],
        [.5, '#000', .1], [.68, '#000', .5], [.77, '#fff', .06], [.82, '#fff', .43],
        [.85, '#fff', .03], [1, '#000', mouth ? .26 : .52]], false, { x1: -1, y1: 0, x2: 1, y2: 0 }, .19);
      function coat(target, side, r, x = 0, y = 0) {
        const offset = side ? .42 : -.07;
        target.append(svgNode('rect', { x: -5, y: -5, width: 10, height: 10, fill: reflection,
          transform: `translate(${x} ${y}) scale(${r}) translate(${offset} 0)` }));
      }
      if (circles) paintEyes(coat);
      else {
        const { x, y } = detailAnchors()[0];
        coat(pattern, 0, Math.max(mouth.height * .65, mouth.width * .21), x, y);
      }
    } else {
      lighting('lacquer-reflection', [[0, '#fff', 0], [.23, '#fff', 0], [.275, '#fff', .12],
        [.29, '#fff', .85], [.335, '#fff', .72], [.35, '#fff', .1], [.39, '#fff', 0], [1, '#fff', 0]]);
      lighting('lacquer-bounce', [[0, '#fff', 0], [.68, '#fff', 0], [.77, '#fff', .18],
        [.81, '#fff', .3], [.83, '#fff', 0], [1, '#fff', 0]]);
    }
  } else if (attribute.texture === 'velvet') {
    // The direction of the pile changes in soft patches. Let the base dye show
    // through between the lit and shaded patches, with fine nap above both.
    lighting('nap-brush', [[0,'#fff',.045],[.4,'#fff',.09],[.7,'#000',.035],[1,'#fff',.02]], true,
      { cx: 80, cy: 160, r: 310, gradientTransform: 'scale(1 .8)' });
    lighting('velvet-diffuse', [[0, '#000', .08], [.5, '#000', .13], [1, '#000', .22]], true);
    attachBakedPattern(defs, id + '-pile', 'velvet', 224, 224, target => {
      const pile = svgNode('filter', { id: id + '-crush', x: 0, y: 0, width: '100%', height: '100%',
        'color-interpolation-filters': 'sRGB' });
      pile.append(
        svgNode('feTurbulence', { type: 'fractalNoise', baseFrequency: '.026 .009', numOctaves: 4,
          seed: 81, stitchTiles: 'stitch' }),
        svgNode('feColorMatrix', { values: '7 0 0 0 -3  7 0 0 0 -3  7 0 0 0 -3  1 0 0 0 0' })
      );
      const tone = svgNode('feComponentTransfer');
      tone.append(svgNode('feFuncA', { type: 'table', tableValues: '.7 .7 .7 .6 .42 .02 .36 .54 .6 .6 .6' }));
      pile.append(tone);
      target.append(pile, svgNode('rect', { width: 224, height: 224, filter: `url(#${id}-crush)` }));
    });
    const pile = svgNode('rect', { id: id + '-cloth', ...box, fill: `url(#${id}-pile)`, opacity: circles ? .94 : .41 });
    detailSamples(pile, [107, 122], [165, 178], [174, 169], .43);
    const nap = svgNode('filter', { id: id + '-nap', filterUnits: 'userSpaceOnUse',
      ...box, 'color-interpolation-filters': 'sRGB' });
    nap.append(svgNode('feTurbulence', { type: 'fractalNoise', baseFrequency: '.48 .24', numOctaves: 2, seed: 173 }),
      svgNode('feColorMatrix', { type: 'saturate', values: 0 }));
    const napContrast = svgNode('feComponentTransfer');
    for (const channel of ['R', 'G', 'B']) napContrast.append(svgNode('feFunc' + channel,
      { type: 'linear', slope: .8, intercept: .12 }));
    napContrast.append(svgNode('feFuncA', { type: 'linear', slope: 0, intercept: 1 }));
    nap.append(napContrast);
    defs.append(nap);
    pattern.append(svgNode('rect', { ...box, filter: `url(#${id}-nap)`, opacity: .24 }));
  } else if (attribute.texture === 'frosted') {
    lighting('ice-body', [[0, '#e3faff', .42], [.45, '#c9e9fa', .2], [1, '#84accb', .1]], true);
    const frost = svgNode('pattern', { id: id + '-frost', patternUnits: 'userSpaceOnUse', width: 120, height: 120,
      patternTransform: 'scale(1.38)' });
    const data = getFrostedData(isUbu);
    frost.append(
      svgNode('path', { d: data.branchesWhite, fill: 'none', stroke: '#275e88', transform: 'translate(.75 .75)', 'stroke-width': 1.1, opacity: .12 + brightness * .36 }),
      trace(svgNode('path', { d: data.branchesWhite, fill: 'none', stroke: '#ecfcff', 'stroke-width': 1, 'stroke-linecap': 'round', opacity: .53 })),
      svgNode('path', { d: data.branchesBlue, fill: 'none', stroke: '#507a9f', 'stroke-width': 1, 'stroke-linecap': 'round', opacity: .4 }),
      svgNode('path', { d: data.diamonds, fill: '#e6faff', opacity: .25 })
    );
    defs.append(frost);
    cover(`url(#${id}-frost)`).setAttribute('opacity', circles ? .62 : .9);
    if (circles) {
      cover(`rgba(12, 51, 87, ${.13 + brightness * .28})`);
      // Larger ice forks cross the pupil and extend into the visible iris ring.
      paintEyes((eye, side) => {
        const crystals = side
          ? [[4, -11, 23, 1.34], [-13, 20, -14, .68]]
          : [[-12, 2, -9, 1.21], [19, -13, 10, .84]];
        for (const [x, y, angle, scale] of crystals) {
          const crystal = svgNode('g', { transform: `translate(${x} ${y}) rotate(${angle}) scale(${scale})` });
          crystal.append(
            svgNode('path', { d: data.crystal, fill: 'none', stroke: '#1c5079', 'stroke-width': 2.6, opacity: .48, transform: 'translate(.8 1)' }),
            trace(svgNode('path', { d: data.crystal, fill: 'none', stroke: '#f3feff', 'stroke-width': 1.65, opacity: .78 })),
            svgNode('path', { d: data.tips, fill: 'none', stroke: '#defbff', 'stroke-width': .85, opacity: .82 })
          );
          eye.append(crystal);
        }
      });
    }
    lighting('ice-glint', [[0, '#fff', 0], [.3, '#fff', .03], [.43, '#defaff', .3],
      [.49, '#fff', .04], [1, '#fff', 0]]);
    sparkle(data.sparkles, .85);
  } else if (attribute.texture === 'woodgrain') {
    lighting('wood-depth', [[0, '#fff', .13], [.5, '#fff', .02], [1, '#000', .16]], true);
    // One stain for both the broad bands and the fine grain. No lit edges along the fibers.
    const ink = dark ? '#dab58a' : '#290e05';
    function wood(target, { bands, fibers, knots }) {
      if (revealPart) {
        revealPart.ink = ink;
        (revealPart.knots ||= []).push(knots);
        if (circles) revealPart.samples.push({ x: 0, y: 0, scale: 1 });
      }
      target.append(
        svgNode('path', { d: bands, fill: ink, opacity: circles ? .64 : .32 }),
        svgNode('path', { d: fibers, fill: 'none', stroke: ink, 'stroke-width': circles ? 1.7 : 1, opacity: circles ? .38 : .18 })
      );
      for (const [x, y, scale] of knots) {
        const knot = svgNode('g', { transform: `translate(${x} ${y}) scale(${scale})` });
        knot.append(
          svgNode('path', { d: 'M-1 -23C2 -13 11 -5 7 6S-1 17 2 28C-6 15 -11 4 -6 -4S1 -15 -1 -23Z M0 -11Q7 2 1 12Q-6 2 0 -11Z',
            fill: 'none', stroke: ink, 'stroke-width': 1.3, opacity: .35 }),
          svgNode('path', { d: 'M0 -7Q6 2 0 9Q-4 3 0 -7Z', fill: ink, opacity: .57 })
        );
        target.append(knot);
      }
    }
    if (circles) {
      // A small knot on one side and the arch of a growth ring on the other.
      paintEyes((eye, side) => wood(eye, side ? {
        bands: 'M-30 33C-33 -14 -11 -16 4 -33C-7 -9 -27 1 -21 33Z M-14 33C-20 4 2 -9 6 -18C6 -7 22 4 13 33C17 10 6 1 4 -5C-5 5 -12 18 -7 33Z M13 -33C11 -5 35 0 23 33C42 -3 20 -8 13 -33Z M-2 33Q1 21 4 12Q7 18 7 33Z',
        fibers: 'M-33 2Q-26 -23 -6 -33M-17 33C-24 -3 6 -14 7 -26C7 -7 25 3 20 33M-4 33Q-6 16 4 4Q12 14 11 33',
        knots: []
      } : {
        bands: 'M-28 -33Q-19 -14 -26 4T-24 33Q-33 4 -31 -4Z M-9 -33C-4 -12 -28 -9 -12 33C-15 0 -3 -9 -9 -33Z M4 -33C-5 -1 22 -4 4 33C31 -7 7 -11 4 -33Z M13 -33Q25 -9 24 33Q35 -9 13 -33Z',
        fibers: 'M-18 -33C-9 -14 -32 1 -18 33M8 -33C9 -8 27 -9 14 33',
        knots: [[-3, 2, 1.1]]
      }));
    } else wood(pattern, getWoodgrainData(isUbu));
  } else if (attribute.texture === 'holographic') {
    lighting('foil-depth', [[0, '#fff', .18], [.3, '#000', .18], [.65, '#fff', .22], [1, '#000', .3]]);
    const rainbow = [[0, '#ff709d', .48], [.16, '#ffe66c', .55], [.32, '#84ffaf', .5],
      [.48, '#6be9ff', .6], [.64, '#8b91ff', .55], [.8, '#ed7cff', .58], [1, '#ff709d', .48]];
    if (circles) {
      const bands = rainbow.map(([stop, colour, opacity]) => [stop, colour, opacity * 1.55]);
      const foil = lightFill('diffraction', bands, false,
        { x1: -1, y1: -.5, x2: 1, y2: .5, spreadMethod: 'repeat' }, .27);
      paintEyes((eye, side, r) => eye.append(svgNode('rect', { x: -2, y: -2, width: 4, height: 4,
        fill: foil, transform: `scale(${r}) translate(${side ? -.45 : .25} 0)` })));
    } else lighting('diffraction', rainbow, false, { x1: 0, y1: 0, x2: 160, y2: 80, spreadMethod: 'reflect' });
    const grooves = svgNode('pattern', { id: id + '-grooves', patternUnits: 'userSpaceOnUse', width: 4, height: 4 });
    grooves.append(svgNode('path', { d: 'M0 0h4', stroke: '#fff', 'stroke-width': .45, opacity: .18 }));
    defs.append(grooves); cover(`url(#${id}-grooves)`);
    lighting('foil-flash', [[0, '#fff', 0], [.38, '#fff', 0], [.46, '#fff', .68],
      [.5, '#fff', .12], [.57, '#fff', 0], [1, '#fff', 0]]);
  } else if (attribute.texture === 'terrazzo') {
    lighting('stone-matrix', [[0, '#fff', .17], [.5, '#fff', .03], [1, '#000', .18]], true);
    const colors = ['#fff', '#100f19', '#ffe0b0', '#536477'];
    // Chips in the central 17 units and the exposed annulus survive their respective clips.
    function chips(target, paths) {
      if (revealPart) {
        (revealPart.chips ||= []).push({ paths, colors });
        if (circles) revealPart.samples.push({ x: 0, y: 0, scale: 1 });
      }
      paths.forEach((d, i) => target.append(svgNode('path', { d, fill: colors[i], opacity: circles ? .87 : .62 })));
    }
    if (circles) paintEyes((eye, side) => chips(eye, side ? [
      'M0 -11L11 -13L15 -5L5 3L-2 -1Z M-27 -11L-19 -17L-15 -7L-24 -2Z M-3 19L13 17L10 26L1 29Z',
      'M-15 -4L-6 -5L1 6L-8 14L-16 5Z M-12 -27L2 -28L-3 -16L-13 -18Z M18 -19L27 -12L22 -4L17 -7Z M-23 9L-16 6L-13 20L-23 18Z',
      'M-10 -12L-4 -15L-5 -8Z M19 2L26 -1L28 8L16 13Z M-16 23L-10 15L-6 26Z M7 -27L15 -24L10 -18Z',
      'M5 7L14 2L10 11L4 14Z M-29 1L-21 3L-27 8Z M13 24L18 14L23 18Z M-19 -20L-15 -26L-15 -20Z'
    ] : [
      'M-14 -6L-6 -14L2 -8L-2 3L-12 1Z M5 -28L21 -22L15 -12L7 -15Z M-24 5L-14 13L-20 21L-29 12Z',
      'M2 1L11 -4L16 7L6 14L-1 8Z M-21 -19L-10 -28L-5 -19L-15 -12Z M18 6L28 2L26 14L21 17Z M-9 20L6 18L3 28L-5 29Z',
      'M-12 6L-5 6L-5 15Z M17 -9L28 -12L29 -3L21 0Z M5 27L11 15L20 21Z M-26 -16L-22 -18L-17 -10L-24 -12Z',
      'M4 -13L11 -10L6 -4Z M-28 -11L-17 -6L-26 1Z M-13 17L-11 27L-18 23Z M-2 6L-2 14L3 13Z'
    ]));
    else chips(pattern, getTerrazzoData(isUbu).chips);
    lighting('aggregate-polish', [[0, '#fff', .15], [.4, '#fff', .04], [1, '#fff', 0]], true);
  } else if (attribute.texture === 'crackle') {
    lighting('glaze-depth', [[0, '#fff', .2], [.5, '#fff', .02], [1, '#000', .22]], true);
    // The intact glaze catches the reflection. Leave the open fractures dark.
    lighting('glaze-sheen', [[0, '#fff', 0], [.3, '#fff', .04], [.42, '#fff', .25],
      [.55, '#fff', .02], [1, '#fff', 0]]);
    const data = getCrackleData(isUbu);
    const glaze = svgNode('g', { id: id + '-glaze' });
    const tints = [['#051730', .13], ['#041c2a', .04], ['#c7f5ff', .07], ['#fff', .18]];
    data.shades.forEach((d, i) => {
      const [fill, opacity] = tints[i];
      glaze.append(svgNode('path', { d, fill, opacity: circles ? opacity * 1.7 : opacity }));
    });
    const key = id + '-cells';
    if (revealPart) revealPart.cells = key;
    // Shared fracture edges meet at round caps, matching the round joins of the closed cells.
    defs.append(svgNode('path', { id: key, d: data.dCells, fill: 'none', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    glaze.append(
      svgNode('use', { href: '#' + key, stroke: '#e4fcff', opacity: dark ? .85 : .64,
        'stroke-width': circles ? 15 : mouth ? 9 : 5.5 }),
      svgNode('use', { href: '#' + key, stroke: '#020f20', opacity: dark ? .56 : .92,
        'stroke-width': circles ? 9 : mouth ? 6 : 3.3 }),
      svgNode('path', { d: data.chips0, fill: '#001027', opacity: .36 }),
      svgNode('path', { d: data.chips1, fill: '#fff', opacity: .58 })
    );
    detailSamples(glaze, [137, 142], [205, 223], [157, 210], .58);
  } else if (attribute.texture === 'plush') {
    lighting('plush-depth', [[0, '#fff', .12], [.5, '#000', .04], [1, '#000', .25]], true);
    attachBakedPattern(defs, id + '-tufts', 'plush', 96, 96, target => {
      const data = getPlushData();
      target.append(
        svgNode('path', { d: data.curls, fill: 'none', stroke: '#150f16', 'stroke-width': 5,
          'stroke-linecap': 'round', opacity: .35, transform: 'translate(.5 1.5)' }),
        svgNode('path', { d: data.curls, fill: 'none', stroke: '#fff6ec', 'stroke-width': 3.6,
          'stroke-linecap': 'round', opacity: .39 })
      );
      for (let i = 0; i < 3; i++) target.append(svgNode('path', { d: data.paths[i], fill: 'none',
        stroke: i ? '#fff' : '#000', 'stroke-width': i === 2 ? .55 : 1.2,
        'stroke-linecap': 'round', opacity: i === 0 ? .13 : i === 1 ? .09 : .17 }));
    });
    const fleece = svgNode('rect', { id: id + '-fleece', ...box, fill: `url(#${id}-tufts)`, opacity: circles ? 1 : .64 });
    if (revealPart) revealPart.tufts = id + '-tufts';
    detailSamples(fleece, [110, 121], [160, 141], [180, 180], 1.54);
  } else if (attribute.texture === 'opalescent') {
    const roll = makeRng();
    lighting('opal-body', [[0, '#fff', .38], [.5, '#fff', .18], [1, '#000', .16]], true);
    const colors = ['#68f7bd', '#ffb45c', '#8896ff', '#ff80ca', '#66e4ff'];
    const fire = svgNode('g', { id: id + '-fire' });
    function flash(i, color, x, y, r) {
      const fill = lightFill('opal-fire-' + i, [[0, color, circles ? .94 : .68],
        [.42, color, circles ? .79 : .46], [.75, color, .18], [1, color, 0]], true,
        { cx: x, cy: y, r: circles ? r * 1.23 : r }, circles ? 10 : 65);
      fire.append(svgNode('rect', { ...box, fill }));
    }
    for (let i = 0; i < 28; i++) {
      flash(i, colors[i % colors.length], -70 + roll() * 500, -70 + roll() * 500, 25 + roll() * 50);
    }
    flash(28, colors[0], 177, 112, 32);
    flash(29, colors[1], 210, 189, 35);
    flash(30, colors[2], 162, 198, 49);
    flash(31, colors[2], 137, 93, 38);
    flash(32, colors[1], 248, 122, 39);
    flash(33, colors[4], 170, 35, 44);
    detailSamples(fire, [104, 234], [180, 103], [194, 191], .31);
    lighting('opal-polish', [[0, '#fff', .38], [.3, '#fff', .14], [1, '#fff', 0]], true,
      { cx: 105, cy: 80, r: 135 });
  } else if (attribute.texture === 'matte') {
    // Printed matte parts share one flat light field, not individual domes.
    lighting('diffuse', [[0, '#fff', .12], [.5, '#fff', .02], [1, '#000', .07]], false,
      { x1: 0, y1: 0, x2: 360, y2: 360 });
    const grain = svgNode('pattern', { id: id + '-grain', patternUnits: 'userSpaceOnUse', width: 48, height: 48 });
    const data = getMatteData();
    for (let i = 0; i < 3; i++) {
      if (data.black[i]) grain.append(svgNode('path', { d: data.black[i], fill: '#000', opacity: data.opacities[i] }));
      if (data.white[i]) grain.append(svgNode('path', { d: data.white[i], fill: '#fff', opacity: data.opacities[i] }));
    }
    defs.append(grain); cover(`url(#${id}-grain)`);
  } else if (attribute.texture === 'crystalline') {
    // An irregular triangulated field avoids a visibly repeating gemstone stamp.
    const data = getCrystallineData();
    const planes = svgNode('g', { id: id + '-planes' });
    const contrast = circles ? 1.38 : 1;
    if (effects) {
      for (const item of data.facets) {
        if ((isUbu && !item.inUbu) || (intersects && !intersects(item.cx, item.cy, item.radius))) continue;
        const facet = svgNode('polygon', { points: item.ptsStr, fill: item.fill, opacity: item.opacity * contrast });
        planes.append(facet);
        const normal = item.light * Math.PI * 2 + matAngle * Math.PI / 180;
        const nx = Math.cos(normal), ny = Math.sin(normal);
        effects.push((x, y) => facet.setAttribute('opacity', Math.max(.025,
          Math.min(.78, item.opacity * contrast + .22 * (x * nx + y * ny)))));
      }
      const ridges = isUbu ? data.ridgesUbu : data.ridgesCard;
      if (ridges) planes.append(svgNode('path', { d: ridges, fill: 'none', stroke: '#fff', 'stroke-width': .65, opacity: .38 }));
      for (let y = 3; y < 9; y++) for (let x = 3; x < 9; x++) {
        if ((x + y * 3) % 4) continue;
        const [px, py] = data.points[y][x];
        const spark = svgNode('path', { d: `M${fmt(px - 5)} ${fmt(py)}h10M${fmt(px)} ${fmt(py - 5)}v10`,
          stroke: '#fff', 'stroke-width': 1.25, 'stroke-linecap': 'round', opacity: 0 });
        planes.append(spark);
        const phase = (x * 1.7 + y * 2.3 + matAngle * Math.PI / 180);
        effects.push((dx, dy) => {
          const alignment = Math.max(0, Math.cos(phase + dx * 3 + dy * 2));
          spark.setAttribute('opacity', Math.pow(alignment, 22) * Math.min(1, Math.hypot(dx, dy) * 3.4));
        });
      }
    } else {
      const whites = isUbu ? data.whiteUbu : data.whiteCard;
      const blacks = isUbu ? data.blackUbu : data.blackCard;
      for (let i = 0; i < data.bucketOpacities.length; i++) {
        if (whites[i]) planes.append(svgNode('path', { d: whites[i], fill: '#fff', opacity: data.bucketOpacities[i] * contrast }));
        if (blacks[i]) planes.append(svgNode('path', { d: blacks[i], fill: '#000', opacity: data.bucketOpacities[i] * contrast }));
      }
      const ridges = isUbu ? data.ridgesUbu : data.ridgesCard;
      if (ridges) planes.append(svgNode('path', { d: ridges, fill: 'none', stroke: '#fff', 'stroke-width': .65, opacity: .38 }));
    }
    detailSamples(planes, [196, 140], [126, 228], [178, 169], .55);
    lighting('luster', [[0, '#fff', .3], [.4, '#fff', 0], [1, '#000', .3]], true);
  } else if (attribute.texture === 'granite') {
    attachBakedPattern(defs, id + '-minerals', circles ? 'granite-eyes' : 'granite', 144, 144, target => {
      const data = getGraniteData();
      const colors = ['#fff', '#000', '#fff', '#000', '#e3cbbb', '#889098'];
      const opacity = circles ? [.27, .5, .56, .29, .18, .22] : [.22, .32, .4, .17, .18, .22];
      data.minerals.forEach((d, i) => target.append(svgNode('path', { d, fill: colors[i], opacity: opacity[i] })));
    });
    const minerals = `url(#${id}-minerals)`;
    if (circles) {
      const stone = svgNode('rect', { id: id + '-stone', ...box, fill: minerals });
      detailSamples(stone, [106, 109], [174, 193], [180, 180], 1.8);
    } else cover(minerals);
    lighting('granite-depth', [[0, '#fff', .06], [.5, '#fff', 0], [1, '#000', .13]], true);
  } else if (attribute.texture === 'satin') {
    lighting('satin-depth', [[0, '#fff', .16], [.3, '#fff', .04], [.65, '#000', .03], [1, '#000', .16]], true);
    // Fine silky fibers with alternating thread opacity
    const silk = svgNode('pattern', { id: id + '-silk', patternUnits: 'userSpaceOnUse', width: 48, height: 48 });
    const data = getSatinData();
    for (let i = 0; i < 2; i++) {
      if (data.black[i]) silk.append(svgNode('path', { d: data.black[i], fill: 'none', stroke: '#000000', 'stroke-width': 0.75, opacity: data.opacities[i] }));
      if (data.white[i]) silk.append(svgNode('path', { d: data.white[i], fill: 'none', stroke: '#ffffff', 'stroke-width': 0.75, opacity: data.opacities[i] }));
    }
    defs.append(silk); cover(`url(#${id}-silk)`);
    // Opposing curves gather the folds on one side and soften them on the other.
    const centre = mouth && detailAnchors()[0];
    const origin = circles ? '' : mouth ? `translate(${centre.x} ${centre.y}) scale(43)`
      : 'translate(180 180) scale(124)';
    const drape = svgNode('radialGradient', { id: id + '-drape', gradientUnits: 'userSpaceOnUse',
      cx: -1.86, cy: .1, fx: -2.06, fy: -.3, r: 1.12, spreadMethod: 'repeat',
      gradientTransform: origin + ' rotate(-8) scale(1 1.24)' });
    for (const [offset, color, opacity] of [[0, '#160b23', .48], [.16, '#10051d', .65],
      [.32, '#160a21', .25], [.46, '#ffffff', 0], [.61, '#fff1fc', .46], [.69, '#fffaf1', .83],
      [.78, '#fff3fa', .38], [.9, '#ffffff', 0], [1, '#160b23', .48]]) {
      drape.append(svgNode('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }));
    }
    const fold = svgNode('radialGradient', { id: id + '-fold', href: '#' + id + '-drape',
      cx: 1.92, cy: .1, fx: 2.17, fy: .4, r: 1.35,
      gradientTransform: origin + ' rotate(-18) scale(1 1.1)' });
    defs.append(drape, fold);
    if (circles) {
      paintEyes((eye, side, r) => {
        const transform = `scale(${r})` + (side ? ' translate(.51 -.37)' : '');
        for (const [name, opacity] of [['drape', 1], ['fold', .55]]) {
          eye.append(svgNode('rect', { x: -2, y: -2, width: 4, height: 4, transform, fill: `url(#${id}-${name})`, opacity }));
        }
      });
    } else {
      cover(`url(#${id}-drape)`);
      cover(`url(#${id}-fold)`).setAttribute('opacity', .55);
    }
    lighting('satin-sheen', [[0, '#fff', 0], [.28, '#fff', .025], [.5, '#fff', .1], [.72, '#fff', .025], [1, '#fff', 0]]);
  } else if (attribute.texture === 'sandstone') {
    const data = getSandstoneData();
    const blend = svgNode('filter', { id: id + '-blend', filterUnits: 'userSpaceOnUse', ...box });
    blend.append(svgNode('feGaussianBlur', { stdDeviation: 3.5 }));
    defs.append(blend);
    const beds = svgNode('g', { id: id + '-beds', filter: `url(#${id}-blend)` });
    // Keep the grain dominant. Small circles need a stronger change of shade across each bed.
    const soft = circles ? .21 : .1, strong = circles ? .35 : .18;
    beds.append(
      svgNode('path', { d: data.strataDark[0], fill: '#000', opacity: soft }),
      svgNode('path', { d: data.strataDark[1], fill: '#000', opacity: strong }),
      svgNode('path', { d: data.strataLight[0], fill: '#fff', opacity: soft }),
      svgNode('path', { d: data.strataLight[1], fill: '#fff', opacity: strong })
    );
    detailSamples(beds, [108, 164], [240, 81], [180, 176], .62);
    attachBakedPattern(defs, id + '-sand', 'sandstone', 96, 96, target => {
      data.grains.forEach((d, i) => target.append(svgNode('path', { d, fill: i % 2 ? '#fff' : '#000', opacity: i < 2 ? .28 : .13 })));
    });
    cover(`url(#${id}-sand)`);
    lighting('sandstone-depth', [[0, '#fff', .06], [.5, '#fff', 0], [1, '#000', .1]], true);
  } else if (attribute.texture === 'starfield') {
    lighting('starfield-space', [[0,'#040516',.35],[.6,'#030513',.6],[1,'#000',.8]], true);
    const far=svgNode('g'), near=svgNode('g'), stars=svgNode('g');
    const colors=['#526cbf','#b15add','#408ba8','#d28a9d'];
    const data = getStarfieldData(isUbu);
    // Gradients use each ellipse's bounding box, so one definition per colour suffices.
    colors.forEach((color, i) => {
      const grad = svgNode('radialGradient', { id: id + '-nebula-' + i });
      for (const [offset, opacity] of [[0, .5], [.35, .23], [1, 0]]) grad.append(svgNode('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }));
      defs.append(grad);
    });
    for (const p of data.nebulae) far.append(svgNode('ellipse', { cx: p.x, cy: p.y, rx: p.rx, ry: p.ry,
      transform: `rotate(${p.rot} ${p.x} ${p.y})`, fill: `url(#${id}-nebula-${p.colorIdx})` }));
    const dust=svgNode('radialGradient',{id:id+'-depth-dust'});
    for(const [offset,opacity] of [[0,.8],[.45,.38],[1,0]])dust.append(svgNode('stop',{offset,'stop-color':'#030511','stop-opacity':opacity}));
    defs.append(dust);
    for(const d of data.dustEllipses) {
      near.append(svgNode('ellipse',{cx:d.cx,cy:d.cy,rx:d.rx,ry:d.ry,transform:'rotate(-28 180 180)',fill:`url(#${id}-depth-dust)`}));
    }
    let { starsWhite, starsBlue } = data;
    if (intersects) {
      starsWhite = starsBlue = '';
      for (const { x, y, r, d, white } of data.stars) {
        if (!intersects(x, y, r + 12)) continue;
        if (white) starsWhite += d;
        else starsBlue += d;
      }
    }
    if (starsWhite) stars.append(svgNode('path', { d: starsWhite, fill: '#f4f7ff', opacity: .55 }));
    if (starsBlue) stars.append(svgNode('path', { d: starsBlue, fill: '#aacbff', opacity: .55 }));
    const wisps=svgNode('filter',{id:id+'-wisps',filterUnits:'userSpaceOnUse',...box,'color-interpolation-filters':'sRGB'});
    wisps.append(svgNode('feTurbulence',{type:'fractalNoise',baseFrequency:'.012 .023',numOctaves:3,seed:67,result:'clouds'}),
      svgNode('feColorMatrix',{in:'clouds',type:'matrix',values:'0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 2 -.45',result:'density'}),
      svgNode('feComposite',{in:'SourceGraphic',in2:'density',operator:'in'}));
    defs.append(wisps);far.setAttribute('filter',`url(#${id}-wisps)`);
    let sky = [far, near, stars];
    if (passes) {
      // A whole card fits in one tile. Rotate the ink once inside each
      // card-aligned layer, then translate it outside the expensive filter.
      const transform = `rotate(${passes.angle + matAngle} ${cx} ${cy}) translate(${cx - 180} ${cy - 180})`;
      sky = passes.sky = sky.map(content => {
        // Establish the resting pose before the first pointer event. Promoting
        // the dust too can split the sky into many separately rasterized layers.
        const layer = svgNode('g', { transform: 'translate(0 0)' }), ink = svgNode('g', { transform });
        if (content === far) layer.style.willChange = 'transform';
        ink.append(content);
        layer.append(ink);
        return layer;
      });
    } else pattern.append(...sky);
    // Keep a steady core under each twinkle, including on static sprites.
    const glow = svgNode('radialGradient', { id: id + '-halo' });
    for (const [offset, opacity] of [[0, .84], [.33, .32], [1, 0]])
      glow.append(svgNode('stop', { offset, 'stop-color': '#85bfff', 'stop-opacity': opacity }));
    defs.append(glow);
    function constellation(target, points) {
      // The star plane can travel 8 units along each axis. Leave holes in
      // the phase list so surviving glints keep their original timing.
      const visible = intersects ? new Array(points.length) : points;
      points.forEach(([x, y, r], i) => {
        if (intersects && !intersects(x, y, r * 1.42 + 12)) return;
        if (intersects) visible[i] = points[i];
        target.append(svgNode('circle', { cx: x, cy: y, r: r * 1.42, fill: `url(#${id}-halo)` }),
          svgNode('circle', { cx: x, cy: y, r: r * .32, fill: '#fff' }));
      });
      sparkle(visible, 1.1, target, .84);
    }
    if (circles) {
      // One bright star inside the pupil and another outside its edge on each side.
      paintEyes((eye, side) => constellation(eye, side
        ? [[4, -5, 10], [-9, 6, 3.5], [19, 12, 8], [-20, -14, 5], [-7, 24, 3]]
        : [[-6, 2, 10], [7, -8, 3], [-8, -21, 8], [21, 9, 5], [-18, 17, 3]]));
    } else if (mouth) {
      const { x, y } = detailAnchors()[0];
      const cluster = svgNode('g', { transform: `translate(${x} ${y})` });
      constellation(cluster, [[-6, -4, 9], [12, 7, 4], [-27, 12, 4], [32, -8, 6]]);
      pattern.append(cluster);
    } else constellation(stars, data.glints);
    if (effects) {
      // Use card-space input for card-space translations. The pattern can
      // face the opposite direction to its stripes, inverting all three offsets.
      const direction = passes?.dir ?? 1;
      const motion = passes ? passes.effects : effects;
      motion.push((x, y) => {
        x *= direction; y *= direction;
        sky[0].setAttribute('transform', `translate(${-x * 3} ${-y * 3})`);
        sky[1].setAttribute('transform', `translate(${-x * 22} ${-y * 22})`);
        sky[2].setAttribute('transform', `translate(${-x * 8} ${-y * 8})`);
      });
    }
  } else if (attribute.texture === 'quartz') {
    lighting('quartz-body', [[0,'#fff',.16],[.5,'#fff',.02],[1,'#000',.18]],true);
    const crystal=svgNode('linearGradient',{id:id+'-crystal',x1:'0%',y1:'0%',x2:'100%',y2:'25%'});
    for(const [offset,color,opacity] of [[0,'#fff',.32],[.24,'#fff',.04],[.55,'#000',.12],[.8,'#fff',.24],[1,'#fff',.06]])
      crystal.append(svgNode('stop',{offset,'stop-color':color,'stop-opacity':opacity}));
    defs.append(crystal);
    const data = getQuartzData(isUbu);
    const prisms = svgNode('g', { id: id + '-prisms' });
    // Leave a shaded flank alongside the lit facet, even on pale base colours.
    const shade = (circles ? .32 : .09) + brightness * (circles ? .32 : .23);
    prisms.append(
      svgNode('path', { d: data.dBody, fill: `url(#${id}-crystal)` }),
      svgNode('path', { d: data.dFace1, fill: '#fff', opacity: circles ? .38 : .2 }),
      svgNode('path', { d: data.dFlank, fill: '#101727', opacity: shade }),
      svgNode('path', { d: data.dFace2, fill: '#fff', opacity: circles ? .88 : .53 }),
      svgNode('path', { d: data.dOutlines, fill: 'none', stroke: '#e6f6ff', 'stroke-width': circles ? 2 : 1, opacity: .62 }),
      svgNode('path', { d: data.dFractures, fill: 'none', stroke: '#fff', 'stroke-width': .5, opacity: .12 })
    );
    sparkle(data.crystalTips, 1, prisms);
    detailSamples(prisms, [184, 150], [120, 168], [180, 160], .48);
    lighting('quartz-glint',[[0,'#fff',0],[.3,'#fff',.02],[.45,'#e8faff',.2],[.6,'#fff',.02],[1,'#fff',0]]);
  } else if (attribute.texture === 'obsidian') {
    lighting('obsidian-glass', [[0, '#fff', .08], [.35, '#000', .12], [1, '#000', .55]], true);
    // Broad shell-like fracture surfaces, with glints on selected curved lips.
    const shell = svgNode('linearGradient', { id: id+'-shell', x1: '25%', y1: '0%', x2: '42%', y2: '100%' });
    for (const [offset,color,opacity] of [[0,'#060616',.74],[.22,'#060616',.46],[.58,'#000',.12],[1,'#e5f4ff',.24]]) {
      shell.append(svgNode('stop', { offset, 'stop-color':color, 'stop-opacity':opacity }));
    }
    defs.append(shell);
    const data = getObsidianData(isUbu);
    const glass = svgNode('g', { id: id + '-glass' });
    // Shade each face in its own bounds so the shadow starts at its own lip.
    for (const d of data.shells) glass.append(svgNode('path', { d, fill: `url(#${id}-shell)`, opacity: circles ? 1 : .65 }));
    glass.append(
      svgNode('path', { d: data.lips, fill: 'none', stroke: '#dcefff', 'stroke-width': circles ? 6 : 1.25, opacity: circles ? .6 : .3 }),
      svgNode('path', { d: data.glints, fill: '#e3f5ff', stroke: '#e3f5ff', 'stroke-width': circles ? 7 : 0,
        'stroke-linejoin': 'round', opacity: circles ? .93 : .47 })
    );
    // Shift the bright arc out of the pupil's shadow on the iris ring.
    const iris = circles && +getAttr(circles[0], 'r') > 17;
    detailSamples(glass, iris ? [259, 188] : [253, 136], iris ? [143, 146] : [169, 202], [173, 232], .235);
    lighting('obsidian-reflection', [[0,'#fff',0],[.3,'#fff',.02],[.48,'#fff',.26],[.64,'#fff',.04],[1,'#fff',0]], true,
      { cx:65, cy:35, r:310, gradientTransform:'translate(30 -15) skewX(-25)' });
  } else if (attribute.texture === 'mosaic') {
    cover(circles ? 'rgba(20,18,16,0.68)' : 'rgba(25,23,21,0.44)');
    const glaze = svgNode('linearGradient', { id: id + '-glaze', x1: '0%', y1: '0%', x2: '75%', y2: '100%' });
    for (const [offset, color, opacity] of [[0, '#fff', .3], [.3, '#fff', .04], [.75, '#000', .04], [1, '#000', .16]])
      glaze.append(svgNode('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }));
    defs.append(glaze);
    const data = getMosaicData(isUbu);
    const tilesId = `${id}-tiles`;
    const tiles = svgNode('g', { id: id + '-mosaic' });
    defs.append(svgNode('path', { id: tilesId, d: data.tiles }));
    tiles.append(svgNode('use', { href: `#${tilesId}`, fill: attribute.hex }));
    const shadeOpacities = circles ? [.13, .23, .34, .46] : [.06, .11, .16, .21];
    for (let i = 0; i < 4; i++) {
      tiles.append(svgNode('path', { d: data.whiteShades[i], fill: '#fff', opacity: shadeOpacities[i] }),
        svgNode('path', { d: data.blackShades[i], fill: '#000', opacity: shadeOpacities[i] }));
    }
    tiles.append(
      svgNode('use', { href: `#${tilesId}`, fill: `url(#${id}-glaze)` }),
      svgNode('path', { d: data.topBevels, fill: 'none', stroke: '#fff', 'stroke-width': circles ? 2 : 1.1, opacity: circles ? .62 : dark ? .45 : .35 }),
      svgNode('path', { d: data.bottomBevels, fill: 'none', stroke: '#000', 'stroke-width': 1.1, opacity: .4 })
    );
    detailSamples(tiles, [136, 217], [228, 183], [180, 180], .97);
  } else if (attribute.texture === 'hammered-metal') {
    lighting('hammered-base', [[0,'#000',.25],[.25,'#fff',.08],[.48,'#fff',.3],[.7,'#000',.08],[1,'#000',.3]]);
    const tile = circles ? 'hammered-metal-eyes' : 'hammered-metal';
    attachBakedPattern(defs, id + '-dents', tile, 160, 160, target => {
      const dentId = id + '-dent';
      const dent = svgNode('linearGradient', { id: dentId, x1: '10%', y1: '0%', x2: '85%', y2: '100%' });
      const stops = circles
        ? [[0, '#fff', .1], [.19, '#000', .56], [.48, '#000', .11], [.78, '#fff', .57], [1, '#fff', .04]]
        : [[0, '#fff', .04], [.2, '#000', .21], [.5, '#000', .025], [.8, '#fff', .21], [1, '#fff', .025]];
      for (const [offset, color, opacity] of stops) {
        dent.append(svgNode('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }));
      }
      target.append(dent);
      const dentFill = `url(#${dentId})`;
      for (const d of getHammeredDentPaths()) target.append(svgNode('path', { d, fill: dentFill }));
    });
    const dents = svgNode('rect', { id: id + '-hammering', ...box, fill: `url(#${id}-dents)` });
    if (revealPart) revealPart.detailId = id + '-hammering';
    detailSamples(dents, [117, 104], [74, 123], [175, 180], 1.22);
  } else if (attribute.texture === 'kintsugi') {
    lighting('kintsugi-glaze', [[0, '#fff', .12], [.5, '#fff', .02], [1, '#000', .2]], true);
    const gold = svgNode('linearGradient', { id: id + '-gold', gradientUnits: 'userSpaceOnUse', x1: 0, y1: 0,
      x2: circles ? 14 : 130, y2: circles ? 11 : 95, spreadMethod: 'reflect' });
    for (const [offset, color] of [[0, '#ffc343'], [.24, '#e09a21'], [.45, '#ffe180'],
      [.49, '#fff9cc'], [.64, '#f8c04f'], [1, '#c47a17']]) {
      gold.append(svgNode('stop', { offset, 'stop-color': color }));
    }
    defs.append(gold);
    if (effects) effects.push((x, y) => gold.setAttribute('gradientTransform', `translate(${x * 35} ${y * 35})`));
    function repair(target, d, side = 0) {
      const key = id + '-cracks-' + side;
      defs.append(svgNode('path', { id: key, d, fill: 'none', 'stroke-linejoin': 'round' }));
      target.append(
        svgNode('use', { href: '#' + key, stroke: '#341d10', 'stroke-width': circles ? 13 : mouth ? 10 : 6 }),
        trace(svgNode('use', { href: '#' + key, stroke: `url(#${id}-gold)`, 'stroke-width': circles ? 8 : mouth ? 6 : 3.8 }))
      );
    }
    if (circles) {
      // Each junction crosses the pupil and reaches the iris at three points.
      paintEyes((eye, side) => repair(eye, side
        ? 'M-34 9L-21 10L-18 5L-9 6L1 0L6 2L9 12L16 17L14 24L20 34M6 2L14 -8L13 -13L21 -20L23 -32'
        : 'M-19 -31L-11 -21L-12 -16L-4 -12L-2 -4L-5 4L-12 7L-13 14L-24 22L-25 29M-2 -4L7 0L15 -2L22 4L26 4L35 12', side));
    } else if (mouth) {
      const { x, y } = detailAnchors()[0];
      const layer = svgNode('g', { transform: `translate(${x} ${y})` });
      repair(layer, 'M-92 -123L-61 -62L-43 -57L-31 -31L-17 -22L-17 -14L-5 -2L-11 10L-22 14L-24 28L-48 53L-52 67L-136 98M-5 -2L8 0L17 -6L33 -2L39 -5L54 7L71 10L84 23L116 34L145 32');
      pattern.append(layer);
    } else {
      const data = getKintsugiData(isUbu);
      for (const [tints, fill] of [[data.whiteTints, '#fff'], [data.blackTints, '#000']]) {
        tints.forEach((d, i) => pattern.append(svgNode('path', { d, fill, 'fill-opacity': i ? .045 : .025 })));
      }
      repair(pattern, data.dCracks);
    }
  } else if (attribute.texture === 'leather') {
    lighting('leather-depth', [[0, '#fff', .08], [.4, '#000', .03], [1, '#000', .2]], true);
    attachBakedPattern(defs, id + '-grain', 'leather', 96, 96, target => {
      target.append(svgNode('rect', { width: 96, height: 96, fill: '#120a08', opacity: .21 }));
      const data = getLeatherData();
      data.cells.forEach((d, i) => target.append(svgNode('path', { d, fill: '#fff3dd', 'fill-opacity': .03 + i * .075,
        stroke: '#160b09', 'stroke-opacity': .46, 'stroke-width': .76 })));
      target.append(svgNode('path', { d: data.grainGlints, fill: 'none', stroke: '#fff5de',
        'stroke-width': .76, opacity: .39, transform: 'translate(.42 .5)' }));
    });
    const hide = svgNode('rect', { id: id + '-hide', ...box, fill: `url(#${id}-grain)`, opacity: circles ? 1 : .68 });
    detailSamples(hide, [107, 122], [166, 173], [180, 180], 1.42);
    lighting('leather-sheen', [[0, '#fff', 0], [.3, '#fff', .02], [.5, '#fff', .07], [.7, '#fff', .02], [1, '#fff', 0]]);
  } else if (attribute.texture === 'carbon-fiber') {
    lighting('carbon-base', [[0, '#000', .35], [.3, '#000', .18], [.5, '#fff', .25], [1, '#000', .45]], true);
    // Tight woven 2x2 checker pattern with alternating reflective strands
    const carbon = svgNode('pattern', { id: id + '-twill', patternUnits: 'userSpaceOnUse', width: 36, height: 36 });
    const data = getCarbonData();
    carbon.append(
      svgNode('path', { d: data.boxHoriz, fill: circles ? '#d4edff' : '#000000', 'fill-opacity': circles ? .23 : .38 }),
      svgNode('path', { d: data.boxVert, fill: '#000000', 'fill-opacity': circles ? .74 : .58 }),
      svgNode('path', { d: data.hWhite, stroke: '#ffffff', 'stroke-width': circles ? 1.4 : .8, opacity: circles ? .62 : .38 }),
      svgNode('path', { d: data.hBlack, stroke: '#000000', 'stroke-width': 0.8, opacity: 0.22 }),
      svgNode('path', { d: data.vWhite, stroke: '#ffffff', 'stroke-width': 0.8, opacity: 0.18 }),
      svgNode('path', { d: data.vBlack, stroke: '#000000', 'stroke-width': 0.8, opacity: 0.14 })
    );
    defs.append(carbon);
    const weave = `url(#${id}-twill)`;
    if (revealPart && circles) revealPart.samples.push({ x: 2, y: 3, scale: .8 }, { x: -15, y: -4, scale: .8 });
    if (circles) {
      // Offset by one strand bundle so opposite checks catch the light in each eye.
      paintEyes((eye, side) => eye.append(svgNode('rect', { x: -60, y: -60, width: 120, height: 120,
        fill: weave, transform: side ? 'scale(.8) translate(15 4)' : 'scale(.8) translate(-2 -3)' })));
    } else cover(weave);
    lighting('carbon-flash-a', [[0, '#fff', 0], [.38, '#fff', 0], [.46, '#fff', .65], [.5, '#fff', .1], [1, '#fff', 0]]);
    lighting('carbon-flash-b', [[0, '#fff', 0], [.52, '#fff', 0], [.6, '#fff', .45], [.66, '#fff', .08], [1, '#fff', 0]]);
  } else if (attribute.texture === 'denim') {
    lighting('denim-diffuse', [[0, '#fff', .06], [.5, '#000', .1], [1, '#000', .25]], true);
    // Group the 3/1 twill into broad diagonal ribs. Preserve the individual threads up close.
    const twill = svgNode('pattern', { id: id + '-denim', patternUnits: 'userSpaceOnUse', width: 32, height: 32,
      patternTransform: circles ? 'scale(3)' : 'scale(1.5)' });
    const data = getDenimData();
    twill.append(
      svgNode('path', { d: data.ribs, stroke: '#07101e', transform: 'translate(0 3.6)', 'stroke-width': 2, opacity: circles ? .55 : .22 }),
      svgNode('path', { d: data.ribs, stroke: '#e8efff', 'stroke-width': 1.6, opacity: circles ? .6 : .1 }),
      svgNode('path', { d: data.weft0, stroke: '#fff', 'stroke-width': .85, 'stroke-linecap': 'round', opacity: .42 }),
      svgNode('path', { d: data.weft1, stroke: '#fff', 'stroke-width': .95, 'stroke-linecap': 'round', opacity: .78 }),
      svgNode('path', { d: data.dark0, stroke: '#000', 'stroke-width': .8, 'stroke-linecap': 'round', opacity: .14 }),
      svgNode('path', { d: data.dark1, stroke: '#000', 'stroke-width': .8, 'stroke-linecap': 'round', opacity: .28 }),
      svgNode('path', { d: data.light0, stroke: '#fff', 'stroke-width': .8, 'stroke-linecap': 'round', opacity: .08 }),
      svgNode('path', { d: data.light1, stroke: '#fff', 'stroke-width': .8, 'stroke-linecap': 'round', opacity: .16 })
    );
    defs.append(twill);
    const denim = `url(#${id}-denim)`;
    if (revealPart && circles) revealPart.samples.push({ x: 0, y: 0, scale: 1 }, { x: -7, y: -5, scale: 1 });
    if (circles) {
      // Half a rib apart so parallel threads fall at different heights in each eye.
      paintEyes((eye, side) => eye.append(svgNode('rect', { x: -48, y: -48, width: 96, height: 96,
        transform: side ? 'translate(7 5)' : 'translate(0 0)', fill: denim })));
    } else cover(denim);
  } else if (attribute.texture === 'bubbled') {
    lighting('bubble-depth', [[0,'#fff',.08],[.5,'#fff',0],[1,'#000',.18]], true);
    const film = svgNode('radialGradient', { id: id + '-film', fx: '37%', fy: '31%' });
    for (const [offset, color, opacity] of [[0, '#fff', .4], [.38, '#fff', .03], [.64, '#061326', .2],
      [.79, '#000815', .66], [.9, '#94f7ff', .55], [.95, '#fff', .8], [1, '#08192b', .75]]) {
      film.append(svgNode('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }));
    }
    // Share a single lens and moving reflection across the whole surface.
    const lens = svgNode('g', { id: id + '-lens' });
    const reflection = svgNode('g', { fill: '#fff' });
    reflection.append(
      svgNode('path', { d: 'M-.82 -.11Q-.7 -.93 .16 -.8Q-.38 -.62 -.47 -.2Q-.66 .05 -.82 -.11Z' }),
      svgNode('circle', { cx: .33, cy: -.62, r: .12 }),
      svgNode('path', { d: 'M-.12 .76Q.52 .37 .76 .04Q.73 .85 -.12 .76Z', fill: '#c3faff', opacity: .85 })
    );
    lens.append(svgNode('circle', { r: 1, fill: `url(#${id}-film)` }), reflection);
    defs.append(film, lens);
    if (effects) effects.push((x, y) => {
      reflection.setAttribute('transform', `rotate(${x * 26 - y * 18})`);
      film.setAttribute('fx', `${37 + x * 14}%`);
      film.setAttribute('fy', `${31 + y * 14}%`);
    });
    if (revealPart) {
      revealPart.lens = id + '-lens';
      revealPart.bubbles = [[], []];
      if (circles) revealPart.samples.push({ x: 0, y: 0, scale: 1 }, { x: 0, y: 0, scale: 1 });
    }
    function bubble(target, x, y, r, side = 0) {
      revealPart?.bubbles[side].push({ x, y, r });
      target.append(svgNode('use', { href: `#${id}-lens`, transform: `translate(${x} ${y}) scale(${r})`, opacity: circles ? 1 : .78 }));
    }
    if (circles) {
      paintEyes((eye, side, r) => {
        const cluster = side ? [[.18, -.15, .83], [-.56, .45, .4], [.24, .79, .19]]
          : [[-.12, .09, .94], [.64, -.52, .3]];
        for (const [x, y, size] of cluster) bubble(eye, x * r, y * r, size * r, side);
      });
    } else {
      for (const { x, y, r } of getBubbledData(isUbu).bubbles) {
        if (!intersects || intersects(x, y, r)) bubble(pattern, x, y, r);
      }
    }
  } else if (attribute.texture === 'lava') {
    lighting('basalt-crust', [[0, '#000', .08], [.5, '#000', .16], [1, '#000', .25]], true);
    const heat=svgNode('radialGradient',{id:id+'-heat'});
    for(const [offset,color,opacity] of [[0,'#ffd16c',.95],[.25,'#ff9c20',.9],[.5,'#ec3a04',.65],[1,'#b72304',0]])
      heat.append(svgNode('stop',{offset,'stop-color':color,'stop-opacity':opacity}));
    defs.append(heat);
    const data = getLavaData(isUbu, intersects);
    const rock = svgNode('g', { id: id + '-rock' });
    if (data.platesDark) rock.append(svgNode('path', { d: data.platesDark, fill: '#000000', 'fill-opacity': 0.22, stroke: '#9e230b', 'stroke-width': 12.5, 'stroke-opacity': .8, 'stroke-linejoin': 'round' }));
    if (data.platesLight) rock.append(svgNode('path', { d: data.platesLight, fill: '#000000', 'fill-opacity': 0.12, stroke: '#9e230b', 'stroke-width': 12.5, 'stroke-opacity': .8, 'stroke-linejoin': 'round' }));
    if (data.platesAll) {
      const platesId = `${id}-plates`;
      defs.append(svgNode('path', { id: platesId, d: data.platesAll }));
      rock.append(
        svgNode('use', { href: `#${platesId}`, fill: 'none', stroke: '#f45b0b', 'stroke-width': circles ? 7 : 5, 'stroke-opacity': .95, 'stroke-linejoin': 'round' }),
        trace(svgNode('use', { href: `#${platesId}`, fill: 'none', stroke: '#ffc34e', 'stroke-width': circles ? 3 : 1.25, 'stroke-opacity': .8, 'stroke-linejoin': 'round' }))
      );
    }
    for (const p of data.meltPockets) {
      rock.append(svgNode('ellipse', { cx: p.cx, cy: p.cy, rx: p.rx, ry: p.ry, fill: `url(#${id}-heat)` }));
    }
    // Three-way splits leave a hot seam in the centre and on the exposed iris.
    detailSamples(rock, [164, 116], [187, 164], [152, 190], .87);
    attachBakedPattern(defs, id + '-crust', 'lava-crust', 96, 96, target => {
      data.dust.forEach((d, i) => target.append(svgNode('path', { d, fill: i ? '#000' : '#b3a09a', opacity: i ? .2 : .14 })));
    });
    cover(`url(#${id}-crust)`);
  } else if (attribute.texture === 'circuitry') {
    lighting('pcb-substrate', [[0,'#fff',.025],[.5,'#000',.04],[1,'#000',.16]], true);
    if (circles) {
      // Fewer, wider tracks keep the chip, bent traces and plated holes separate.
      paintEyes((eye, side) => {
        const tracks = side
          ? 'M-34 -24H-6L5 -13H34M-34 -16H-11L1 -4H8M-34 9H-18L-12 3H8M8 10H-2V22H-30M8 17H5V34M16 20V34M23 20V34'
          : 'M-34 -22H-4L6 -12H34M-14 -5H3L12 4H34M-14 2H0V12H25M-14 9H-7V20H13L23 30M-14 16V34M-22 16V34M25 -34V-20H10';
        const pads = side ? [[-12,3],[-2,22],[6,-13]] : [[3,-5],[0,12],[-7,20],[10,-20]];
        eye.append(
          svgNode('path', { d: tracks, fill: 'none', stroke: '#171a19', 'stroke-width': 5, opacity: .85 }),
          trace(svgNode('path', { d: tracks, fill: 'none', stroke: '#f2ce82', 'stroke-width': 2.6 })),
          svgNode('path', { d: side ? 'M7 -9H25V20H7Z' : 'M-26 -11H-11V16H-26Z',
            fill: '#161b1e', stroke: '#b9beb8', 'stroke-width': 1.2 }),
          svgNode('path', { d: side ? 'M3 -4H7M3 3H7M3 10H7M3 17H7M25 -4H30M25 3H30M25 10H30M25 17H30'
            : 'M-11 -5H-6M-11 2H-6M-11 9H-6M-26 -5H-31M-26 2H-31M-26 9H-31', stroke: '#e3e4d6', 'stroke-width': 3.4 })
        );
        for (const [cx, cy] of pads) eye.append(trace(svgNode('circle', { cx, cy, r: 3.1, fill: '#191916', stroke: '#ffe2a0', 'stroke-width': 2.2 })));
      });
    } else {
      const board = svgNode('pattern', { id: id + '-board', patternUnits: 'userSpaceOnUse', width: 360, height: 360 });
      const data = getCircuitryData();
      board.append(
        svgNode('path', { d: data.dTraceBacking, fill: 'none', stroke: '#111513', 'stroke-width': 2.3, opacity: .68 }),
        trace(svgNode('path', { d: data.dTraceGold, fill: 'none', stroke: '#d6b574', 'stroke-width': 1.15, opacity: .88 })),
        trace(svgNode('path', { d: data.dTraceSilver, fill: 'none', stroke: '#cdd2cf', 'stroke-width': 1.15, opacity: .88 })),
        trace(svgNode('path', { d: data.dVias, fill: '#171b18', stroke: '#dbbc80', 'stroke-width': 1 })),
        svgNode('path', { d: data.dChips, fill: '#1a1c1c', stroke: '#888b80', 'stroke-width': .55 }),
        svgNode('path', { d: data.dChipPins, stroke: '#b1ae99', 'stroke-width': 1.2 }),
        svgNode('path', { d: data.dMarkings, stroke: '#c7c7b4', 'stroke-width': .5, opacity: .35 }),
        svgNode('path', { d: data.dSmdGold, fill: '#777469', stroke: '#c2b9a1', 'stroke-width': .4 }),
        svgNode('path', { d: data.dSmdDark, fill: '#292c29', stroke: '#c2b9a1', 'stroke-width': .4 })
      );
      defs.append(board); cover(`url(#${id}-board)`);
    }
    lighting('pcb-sheen', [[0,'#fff',.07],[.5,'#fff',.015],[1,'#fff',0]], true);
  } else if (attribute.texture === 'liquid') {
    lighting('liquid-depth', [[0,'#fff',.12],[.4,'#000',.02],[1,'#000',.3]], true);
    // Sample one periodic wave surface; shared normals produce connected reflections.
    const ripples = svgNode('pattern', { id: id + '-ripples', patternUnits: 'userSpaceOnUse', width: 360, height: 360 });
    const tileUrl = prepareLiquidTile();
    if (tileUrl) {
      ripples.append(svgNode('image', { width: 360, height: 360, href: tileUrl }));
    } else {
      const shades = getLiquidShades();
      const soften = svgNode('filter', { id: id + '-ripple-soften', x: '-5%', y: '-5%', width: '110%', height: '110%' });
      soften.append(svgNode('feGaussianBlur', { stdDeviation: .35 })); defs.append(soften);
      const waterSurface = svgNode('g', { filter: `url(#${id}-ripple-soften)` });
      shades.forEach((d, i) => { if (d) waterSurface.append(svgNode('path', { d, fill: i < 9 ? '#000' : '#fff', opacity: i < 9 ? (9 - i) * .025 : (i - 9) * .035 })); });
      ripples.append(waterSurface);
    }
    defs.append(ripples);
    // Reinforce the same moving crests over a darker base on the smallest surfaces.
    const water = svgNode('g', { id: id + '-water' });
    const layer = { ...box, fill: `url(#${id}-ripples)` };
    if (circles) {
      cover(`rgba(0, 10, 24, ${.12 + brightness * .33})`);
      water.append(svgNode('rect', { ...layer, opacity: .85 }));
    }
    water.append(svgNode('rect', layer));
    detailSamples(water, [128, 135], [245, 174], [180, 185], .39);
    animate((x, y, time) => ripples.setAttribute('patternTransform', `translate(${Math.sin(time * .22) * 7 + x * 3} ${Math.cos(time * .17) * 9 + y * 3}) scale(${1 + Math.sin(time * .19) * .025} ${1 + Math.cos(time * .23) * .025})`));
    lighting('liquid-reflection', [[0, '#fff', .03], [.4, '#fff', .13], [.7, '#fff', .02], [1, '#fff', 0]], true);
  }
  defs.append(pattern);
  return `url(#${id})`;
}


function sandstoneEdge(defs, id) {
  const grain = svgNode('pattern', { id, patternUnits: 'userSpaceOnUse', width: 48, height: 48 });
  const data = getSandstoneEdgeData();
  grain.append(
    svgNode('path', { d: data.dark, fill: '#000', opacity: .26 }),
    svgNode('path', { d: data.light, fill: '#fff', opacity: .26 })
  );
  defs.append(grain);
  return `url(#${id})`;
}

const DEFAULT_EDGE_BOUNDS = deepFreeze({ x: 0, y: 0, width: 360, height: 360 });

// Tight bounding box inside `bounds` for shape silhouettes so feMorphology and mask buffers only
// allocate and erode over the feature's actual area instead of the entire canvas.
function shapeBounds(shapes, pad = 4, bounds = DEFAULT_EDGE_BOUNDS) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const shape of shapes) {
    if (getAttr(shape, 'transform')) return { ...bounds };
    const tag = tagOf(shape);
    if (tag === 'circle') {
      const cx = +getAttr(shape, 'cx'), cy = +getAttr(shape, 'cy'), r = +getAttr(shape, 'r');
      if (cx - r < minX) minX = cx - r;
      if (cx + r > maxX) maxX = cx + r;
      if (cy - r < minY) minY = cy - r;
      if (cy + r > maxY) maxY = cy + r;
    } else if (tag === 'rect') {
      const x = +(getAttr(shape, 'x') || 0), y = +(getAttr(shape, 'y') || 0);
      const w = +getAttr(shape, 'width'), h = +getAttr(shape, 'height');
      if (x < minX) minX = x;
      if (x + w > maxX) maxX = x + w;
      if (y < minY) minY = y;
      if (y + h > maxY) maxY = y + h;
    } else if (tag === 'path') {
      const d = getAttr(shape, 'd') || '';
      if (/[aAcCsStThHvVmlq]/.test(d)) return { ...bounds };
      const nums = d.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi);
      if (!nums) return { ...bounds };
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const x = +nums[i], y = +nums[i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    } else {
      return { ...bounds };
    }
  }
  if (!Number.isFinite(minX)) return { ...bounds };
  const x0 = Math.max(bounds.x, Math.floor(minX - pad));
  const y0 = Math.max(bounds.y, Math.floor(minY - pad));
  const x1 = Math.min(bounds.x + bounds.width, Math.ceil(maxX + pad));
  const y1 = Math.min(bounds.y + bounds.height, Math.ceil(maxY + pad));
  return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
}

function disjointCircles(shapes) {
  if (!shapes.length || shapes.length > 2) return null;
  const circles = [];
  for (const shape of shapes) {
    if (tagOf(shape) !== 'circle' || getAttr(shape, 'clip-path') || getAttr(shape, 'transform')) return null;
    circles.push({ cx: +getAttr(shape, 'cx'), cy: +getAttr(shape, 'cy'), r: +getAttr(shape, 'r') });
  }
  if (circles.length === 2) {
    const [a, b] = circles;
    if (Math.hypot(a.cx - b.cx, a.cy - b.cy) < a.r + b.r) return null;
  }
  return circles;
}

function annulusPath(circles, width) {
  let d = '';
  for (const { cx, cy, r } of circles) {
    const ri = Math.max(0, r - width);
    const rf = fmt2(r), r2f = fmt2(2 * r);
    d += `M${fmt2(cx - r)} ${fmt2(cy)}a${rf} ${rf} 0 1 0 ${r2f} 0a${rf} ${rf} 0 1 0 -${r2f} 0Z`;
    if (ri > 0) {
      const rif = fmt2(ri), ri2f = fmt2(2 * ri);
      d += `M${fmt2(cx - ri)} ${fmt2(cy)}a${rif} ${rif} 0 1 0 ${ri2f} 0a${rif} ${rif} 0 1 0 -${ri2f} 0Z`;
    }
  }
  return d;
}

function disjointRects(shapes) {
  if (!shapes.length) return null;
  const rects = [];
  for (const shape of shapes) {
    if (tagOf(shape) !== 'rect' || getAttr(shape, 'clip-path') || getAttr(shape, 'transform') || getAttr(shape, 'rx') || getAttr(shape, 'ry')) return null;
    const x = +(getAttr(shape, 'x') || 0), y = +(getAttr(shape, 'y') || 0);
    const w = +getAttr(shape, 'width'), h = +getAttr(shape, 'height');
    if (!(w > 0) || !(h > 0)) return null;
    rects.push({ x, y, w, h });
  }
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    for (let j = i + 1; j < rects.length; j++) {
      const b = rects[j];
      if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) return null;
    }
  }
  return rects;
}

function rectBandPath(rects, inner, outer) {
  let d = '';
  for (const { x, y, w, h } of rects) {
    const ow = w - inner * 2, oh = h - inner * 2;
    if (ow <= 0 || oh <= 0) continue;
    d += `M${fmt2(x + inner)} ${fmt2(y + inner)}h${fmt2(ow)}v${fmt2(oh)}h${fmt2(-ow)}Z`;
    const iw = w - outer * 2, ih = h - outer * 2;
    if (iw > 0 && ih > 0) {
      d += `M${fmt2(x + outer)} ${fmt2(y + outer)}h${fmt2(iw)}v${fmt2(ih)}h${fmt2(-iw)}Z`;
    }
  }
  return d;
}

function appendFuzzPattern(defs, key, plush) {
  const fuzz = svgNode('pattern', { id: key + '-fuzz', patternUnits: 'userSpaceOnUse', width: 8, height: 8 });
  fuzz.append(svgNode('path', { d: 'M0 1l2 1M4 0l-1 3M7 3l-2 2M1 6l2-1M5 7l2 1', stroke: '#fff', 'stroke-width': plush ? 1.2 : .65, 'stroke-linecap': 'round' }));
  defs.append(fuzz);
  return `url(#${key}-fuzz)`;
}

const stitchDashes = { plush: [7, 4], leather: [9, 5], denim: [5, 3] };
function appendStitches(seam, seamContours, plush, leather, scaledMark, strokeScale) {
  const baseDash = plush ? stitchDashes.plush : leather ? stitchDashes.leather : stitchDashes.denim;
  const dashAttr = scaledMark ? baseDash.map(v => +(v * strokeScale).toFixed(2)).join(' ') : baseDash.join(' ');
  const widthAttr = scaledMark ? +(16 * strokeScale).toFixed(2) : 16;
  for (const shape of seamContours) {
    const stitch = shape.cloneNode(true);
    stitch.setAttribute('fill', 'none');
    stitch.setAttribute('stroke', plush ? '#e7d5be' : leather ? '#edc78e' : '#ffd38a');
    stitch.setAttribute('stroke-width', widthAttr);
    stitch.setAttribute('stroke-dasharray', dashAttr);
    // The wide stroke is cropped by the inset band. Round caps would fill every gap.
    stitch.setAttribute('stroke-linecap', 'butt');
    seam.append(stitch);
  }
}

function materialEdge(defs, face, shapes, attribute, id, effects, seamContours = shapes, options = null) {
  const bounds = options?.bounds || DEFAULT_EDGE_BOUNDS;
  const region = shapeBounds(shapes, 6, bounds);
  let scaleFactor = 1;
  for (const shape of shapes) {
    const m = /\bscale\(\s*([\d.]+)/.exec(getAttr(shape, 'transform') || '');
    if (m && +m[1] > 0 && +m[1] < scaleFactor) scaleFactor = +m[1];
  }
  const scaledMark = scaleFactor < 0.5;
  const rects = disjointRects(shapes);
  if (['denim', 'leather', 'plush', 'velvet'].includes(attribute.texture)) {
    const plush = attribute.texture === 'plush', velvet = attribute.texture === 'velvet', leather = attribute.texture === 'leather';
    // Erode the union, so the joined eyes have no seam through their overlap.
    // Clip dashed strokes to the inset bands. Keep one narrow row on tiny sewn parts.
    // Back-face scaled oomarks scale erosion bands & inverse-scale stitch stroke-width/dasharray
    // so stitches fall cleanly inside userSpaceOnUse masks without eroding through 6.8px eye rings.
    const small = shapes.every(shape => Number(getAttr(shape, 'r')) > 0 && Number(getAttr(shape, 'r')) <= 17);
    const bandScale = scaledMark ? 0.45 : 1;
    const strokeScale = bandScale / scaleFactor;
    const rawBands = [[0, 0, plush || velvet ? 3 : 2]];
    if (plush || leather) rawBands.push(small ? [1, 1, 3] : plush ? [1, 2, 6] : [1, 3, 5.5]);
    else if (!small && !velvet) rawBands.push([1, 2, 4], [2, 6, 8]);
    // Both rows of a Denim stripe clip the same dashed stroke to disjoint bands.
    // The face reveal still needs its two independently animated rows.
    const secondRow = rects && options?.lightBox && rawBands.length === 3 ? rawBands.pop() : null;
    for (const [index, rawInner, rawOuter] of rawBands) {
      const inner = scaledMark ? +(rawInner * bandScale).toFixed(2) : rawInner;
      const outer = scaledMark ? +(rawOuter * bandScale).toFixed(2) : rawOuter;
      const key = `${id}-seam-${index}`;
      if (rects) {
        let band = rectBandPath(rects, inner, outer);
        if (index && secondRow) band += rectBandPath(rects, secondRow[1], secondRow[2]);
        if (!band) continue;
        if (!index) {
          const seam = svgNode('g', { opacity: velvet ? .48 : plush ? .38 : .2 });
          seam.append(svgNode('path', { d: band, 'fill-rule': 'evenodd', fill: '#000' }));
          if (velvet || plush) seam.append(svgNode('path', { d: band, 'fill-rule': 'evenodd', fill: appendFuzzPattern(defs, key, plush) }));
          face.append(seam);
        } else {
          const clip = svgNode('clipPath', { id: key + '-clip', clipPathUnits: 'userSpaceOnUse' });
          clip.append(svgNode('path', { d: band, 'clip-rule': 'evenodd' }));
          defs.append(clip);
          const seam = svgNode('g', { 'clip-path': `url(#${key}-clip)`, opacity: plush ? .72 : .65 });
          appendStitches(seam, seamContours, plush, leather, scaledMark, strokeScale);
          options?.stitches?.push(seam);
          face.append(seam);
        }
        continue;
      }
      const filter = svgNode('filter', { id: key, filterUnits: 'userSpaceOnUse', ...region });
      filter.append(svgNode('feMorphology', { in: 'SourceAlpha', operator: 'erode', radius: inner, result: 'outer' }),
        svgNode('feMorphology', { in: 'SourceAlpha', operator: 'erode', radius: outer, result: 'inner' }),
        svgNode('feComposite', { in: 'outer', in2: 'inner', operator: 'out' }));
      const mask = svgNode('mask', { id: key + '-mask', maskUnits: 'userSpaceOnUse', ...region,
        style: 'mask-type:alpha' });
      const union = svgNode('g', { fill: '#fff', filter: `url(#${key})` });
      for (const shape of shapes) union.append(shape.cloneNode(true));
      mask.append(union); defs.append(filter, mask);
      const seam = svgNode('g', { mask: `url(#${key}-mask)`, opacity: index ? (plush ? .72 : .65) : (velvet || plush ? .12 : .2) });
      if (!index) {
        seam.append(svgNode('rect', { ...region, fill: '#000' }));
        if (velvet || plush) {
          seam.setAttribute('opacity', velvet ? .48 : .38);
          seam.append(svgNode('rect', { ...region, fill: appendFuzzPattern(defs, key, plush) }));
        }
      } else {
        appendStitches(seam, seamContours, plush, leather, scaledMark, strokeScale);
        options?.stitches?.push(seam);
      }
      face.append(seam);
    }
    return;
  }
  // Erode the combined silhouette so overlapping eyes never acquire an internal seam.
  const finish = EDGE_FINISHES[attribute.texture];
  if (!finish) return;
  const matAngle = Number.isFinite(attribute?.angle) ? attribute.angle : 0;
  const light = options?.lightBox || { x1: 30, y1: 20, x2: 330, y2: 340, cx: 180, cy: 180, angle: matAngle, shift: 38 };
  const gradient = svgNode('linearGradient', { id: id + '-light', gradientUnits: 'userSpaceOnUse',
    x1: light.x1, y1: light.y1, x2: light.x2, y2: light.y2, gradientTransform: `rotate(${light.angle} ${light.cx} ${light.cy})` });
  for (const [offset, color, opacity] of finish.stops) gradient.append(svgNode('stop', {
    offset, 'stop-color': color, 'stop-opacity': opacity
  }));
  defs.append(gradient);
  if (effects) effects.push((x, y) => gradient.setAttribute('gradientTransform',
    `translate(${x * light.shift} ${y * light.shift}) rotate(${light.angle} ${light.cx} ${light.cy})`));
  const crumbs = attribute.texture === 'sandstone' ? sandstoneEdge(defs, id+'-crumbs') : null;
  const rimScale = scaledMark ? 0.55 : 1;
  // Disjoint unclipped circles and rects need no feMorphology or mask surfaces:
  // an even-odd path draws the exact inset rim directly.
  const circles = !crumbs ? disjointCircles(shapes) : null;
  const analytic = circles ? w => annulusPath(circles, w) : rects ? w => rectBandPath(rects, 0, w) : null;
  if (analytic) {
    for (const [index, rawWidth] of [finish.width, finish.rim].entries()) {
      const width = scaledMark ? +(rawWidth * rimScale).toFixed(2) : rawWidth;
      const d = analytic(width);
      if (!d) continue;
      face.append(svgNode('path', {
        d,
        'fill-rule': 'evenodd',
        fill: `url(#${id}-light)`,
        opacity: index ? .8 : attribute.texture === 'granite' ? .68 : .38
      }));
      if (crumbs && !index) face.append(svgNode('path', { d, 'fill-rule': 'evenodd', fill: crumbs }));
    }
    return;
  }
  for (const [index, rawWidth] of [finish.width, finish.rim].entries()) {
    const width = scaledMark ? +(rawWidth * rimScale).toFixed(2) : rawWidth;
    const key = id + '-' + index;
    const filter = svgNode('filter', { id: key + '-cut', filterUnits: 'userSpaceOnUse',
      ...region, 'color-interpolation-filters': 'sRGB' });
    filter.append(svgNode('feMorphology', { in: 'SourceAlpha', operator: 'erode', radius: Math.max(.5, width), result: 'inset' }));
    if (crumbs) filter.append(
      svgNode('feTurbulence', { type:'fractalNoise', baseFrequency:.28, numOctaves:2, seed:317, result:'grain' }),
      svgNode('feDisplacementMap', { in:'inset', in2:'grain', scale:(index ? 1.4 : 4) * rimScale, xChannelSelector:'R', yChannelSelector:'G', result:'inset' }));
    filter.append(svgNode('feComposite', { in: 'SourceGraphic', in2: 'inset', operator: 'out' }));
    const mask = svgNode('mask', { id: key + '-mask', maskUnits: 'userSpaceOnUse',
      maskContentUnits: 'userSpaceOnUse', ...region });
    const silhouette = svgNode('g', { fill: '#fff', filter: `url(#${key}-cut)` });
    for (const shape of shapes) silhouette.append(shape.cloneNode(true));
    mask.append(silhouette); defs.append(filter, mask);
    face.append(svgNode('rect', { ...region, fill: `url(#${id}-light)`,
      mask: `url(#${key}-mask)`, opacity: index ? .8 : attribute.texture === 'granite' ? .68 : .38 }));
    if (crumbs && !index) face.append(svgNode('rect', { ...region, fill:crumbs, mask:`url(#${key}-mask)` }));
  }
}
  return { svgNode, material, materialEdge, stitchDashes, sandstoneEdge, shapeBounds, disjointCircles, annulusPath, disjointRects, rectBandPath };
}

module.exports = { createMaterialPainter };
