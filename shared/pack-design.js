// Versioned print settings. Inputs and exported templates share the same allowlist.
(function (root) {
  'use strict';
  const shapes = { booster: 'Vertical booster', starter: 'Horizontal foil', plastic: 'Cellophane',
    foil: 'Round foil', blob: 'Powdered alloy', gumball: 'Gumball capsule', egg: 'Egg',
    gift: 'Gift box', cookie: 'Fortune cookie', envelope: 'Envelope' };
  const fonts = ['Uburoom Sans', 'Arial', 'Georgia', 'monospace'];
  const blends = ['source-over','multiply','screen','overlay','soft-light','hard-light','lighten','darken','difference'];
  const defaults = () => ({ shape: 'booster', mode: 'overlay', base: '#31308c', accent: '#ed5672',
    gradient: true, angle: 135, materialAngle: 135, material: -1, intensity: 45, shine: 55, holo: 20, shadow: 35,
    glow: 20, fxColor: '#ffca65', particles: 45, speed: 100, reveal: 'burst', sound: 'default', audio: null, layers: [] });
  const layer = kind => ({ kind, name: '', x: 50, y: 50, w: 65, h: 32, rotation: 0, opacity: 100, blend: 'source-over',
    visible: true, locked: false, text: '', font: fonts[0], color: '#ffffff', outline: '#14142d', stroke: 0, image: null,
    left: 0, top: 0, right: 0, bottom: 0 });
  function normalize(d) {
    function check(ok) { if (!ok) throw Error('Invalid pack design.'); }
    function between(n, lo = 0, hi = 100) { check(Number.isFinite(n) && n >= lo && n <= hi); return n; }
    function choice(n, choices) { check(choices.includes(n)); return n; }
    function color(s) { check(typeof s === 'string' && /^#[a-f0-9]{6}$/i.test(s)); return s; }
    function hash(s) { check(typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)); return s; }
    const bool = v => choice(v, [true, false]);
    check(d && Array.isArray(d.layers) && d.layers.length <= 32 && Number.isInteger(d.material));
    return {
      shape: choice(d.shape, Object.keys(shapes)), mode: choice(d.mode, ['overlay','replace']),
      base: color(d.base), accent: color(d.accent), gradient: bool(d.gradient), angle: between(d.angle, 0, 360),
      materialAngle: between(d.materialAngle ?? d.angle,0,360), material: between(d.material, -1, 31), intensity: between(d.intensity), shine: between(d.shine),
      holo: between(d.holo), shadow: between(d.shadow), glow: between(d.glow), fxColor: color(d.fxColor),
      particles: between(d.particles), speed: between(d.speed, 50, 200),
      reveal: choice(d.reveal, ['burst','confetti','stars','none']),
      sound: choice(d.sound, ['default','silent','custom', ...Object.keys(shapes)]),
      audio: d.audio === null ? null : hash(d.audio),
      layers: d.layers.map(l => {
        check(l && typeof l.text === 'string' && l.text.length <= 128 && !/[\x00-\x1f]/.test(l.text));
        const kind = choice(l.kind, ['image','logo','text','title']);
        check(l.left + l.right < 100 && l.top + l.bottom < 100);
        const name = l.name ?? '';
        check(typeof name === 'string' && name.length <= 64 && !/[\x00-\x1f]/.test(name));
        return { kind, name, x: between(l.x,-100,200), y: between(l.y,-100,200), w: between(l.w,1,400),
          h: between(l.h,1,400), rotation: between(l.rotation,-360,360), opacity: between(l.opacity),
          blend: choice(l.blend, blends), visible: bool(l.visible), locked: bool(l.locked),
          text: l.text, font: choice(l.font,fonts), color: color(l.color), outline: color(l.outline),
          stroke: between(l.stroke,0,20), image: kind === 'image' ? hash(l.image) : null,
          left: between(l.left), right: between(l.right), top: between(l.top), bottom: between(l.bottom) };
      })
    };
  }
  function link(code, origin) {
    // Dot-only path segments are normalized away by URL parsers.
    const part = code === '.' || code === '..' ? '?code=' + code : encodeURIComponent(code);
    return origin + '/redeem/' + part;
  }
  const api = { shapes, fonts, blends, defaults, layer, normalize, link };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ubuPackDesign = api;
})(globalThis);
