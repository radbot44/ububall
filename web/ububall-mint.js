'use strict';
/* The Ubu Mint's stage (docs/rink-stage.md, decision 2): centre ice from close up, in the dark, with a light on each thing
   there is to look at. This says where things stand, and runs the lights and the camera. site.js has the packs and what
   they do, and the effects catalog borrows the lights. Styles are in ububall-mint.css. */
globalThis.ububallMint = (() => {
  const clamp = (lo, v, hi) => Math.min(hi, Math.max(lo, v));

  // ---- The lights. The page is dark but for a pool of light under each beam, and the dark is printed: its dots grow away
  // from the light until they have all of it. `spots` are { x, y, r, alpha, color } in pixels, `u` is the size of the print
  // and the lamps hang at the height of `lamp`. A spot with `glow` has no lamp: what is there shines by itself. ----
  const LAMP = [223, 232, 255], DARK = '#040509';
  const tinted = (hex, part) => LAMP.map((v, i) => Math.round(v + (parseInt(hex.slice(2 * i + 1, 2 * i + 3), 16) - v) * part)).join(' ');
  // The ink uses the same dot centres and radii on both renderers. Batch the circles into
  // one full-resolution draw, then composite onto the existing light canvas at 1:1.
  function dotRenderer() {
    const layer = document.createElement('canvas');
    const gl = layer.getContext('webgl2', { alpha: true, premultipliedAlpha: true, depth: false,
      antialias: false, failIfMajorPerformanceCaveat: true });
    if (!gl) return null;
    const program = gl.createProgram(), buffer = gl.createBuffer();
    if (!program || !buffer) return null;
    function shader(type, code) {
      const stage = gl.createShader(type);
      gl.shaderSource(stage, code);
      gl.compileShader(stage);
      gl.attachShader(program, stage);
      gl.deleteShader(stage);
    }
    shader(gl.VERTEX_SHADER, `#version 300 es
      layout(location=0) in vec3 circle;
      uniform vec3 viewport;
      out vec2 offset;
      flat out float radius;
      void main() {
        radius = circle.z * viewport.z;
        offset = vec2((gl_VertexID & 1) * 2 - 1, (gl_VertexID & 2) - 1) * (radius + .75);
        vec2 p = (circle.xy * viewport.z + offset) / viewport.xy;
        gl_Position = vec4(p.x * 2. - 1., 1. - p.y * 2., 0., 1.);
      }`);
    shader(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      in vec2 offset;
      flat in float radius;
      uniform vec3 ink;
      out vec4 pixel;
      void main() {
        float edge = length(offset) - radius;
        if (edge > .71) discard;
        float coverage = 1.;
        // Interior pixels are solid. Integrate the circle's width across eight
        // narrow strips of the boundary pixel, including subpixel-sized dots.
        if (edge > -.71) {
          coverage = 0.;
          vec2 p = abs(offset);
          if (p.y > p.x) p = p.yx;
          for (int i=0; i<8; i++) {
            float y = p.y + (float(i) - 3.5) / 8.;
            float halfWidth = sqrt(max(0., radius * radius - y * y));
            coverage += max(0., min(p.x + .5, halfWidth) - max(p.x - .5, -halfWidth)) / 8.;
          }
        }
        pixel = vec4(ink, 1.) * coverage;
      }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.uniform3fv(gl.getUniformLocation(program, 'ink'), [1, 3, 5].map(i => parseInt(DARK.slice(i, i + 2), 16) / 255));
    const viewport = gl.getUniformLocation(program, 'viewport');
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 1);
    let circles = new Float32Array(3 * 8192), n = 0, check = true;
    function add(x, y, r) {
      if (n === circles.length) {
        const more = new Float32Array(n * 2);
        more.set(circles);
        circles = more;
      }
      circles[n++] = x; circles[n++] = y; circles[n++] = r;
    }
    function draw(g, scale) {
      const { width, height } = g.canvas;
      if (gl.isContextLost()) return false;
      if (layer.width !== width || layer.height !== height) {
        layer.width = width; layer.height = height;
        gl.viewport(0, 0, width, height);
        check = true;
      }
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) return false;
      gl.uniform3f(viewport, width, height, scale);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (n) {
        gl.bufferData(gl.ARRAY_BUFFER, circles, gl.STREAM_DRAW, 0, n);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n / 3);
        n = 0;
        // Catch unsupported draws or failed allocations without a GPU round trip every frame.
        if (check && gl.getError() !== gl.NO_ERROR) return false;
        check = false;
      }
      g.save();
      try {
        g.resetTransform();
        g.drawImage(layer, 0, 0);
      } finally { g.restore(); }
      return true;
    }
    return { add, draw, shrink() { if (layer.width > 1) layer.width = layer.height = 1; } };
  }
  let gpu;
  function printDots(g, w, h, u, tone, scale) {
    // The effects workbench supplies its own canvas and transform. Only the live Mint
    // needs the extra buffer. Keep Canvas for unavailable, lost or undersized contexts.
    if (scale) {
      try {
        if (gpu === undefined) gpu = dotRenderer();
        if (gpu) {
          ububallMould.dots(w, h, u, tone, gpu.add);
          if (gpu.draw(g, scale)) return;
        }
      } catch { /* Context creation or copying the layer can fail. Draw this frame below. */ }
      gpu = null;
    }
    g.fillStyle = DARK;
    ububallMould.dots(w, h, u, tone, (x, y, r) => {
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    });
  }

  function paintLights(g, { w, h, u, lamp, scale }, spots) {
    // A beam is narrower than its pool. Keep one pitch of margin for edge dots.
    const lit = spots.filter(s => s.alpha > .004 && s.x + s.r >= -20 * u && s.x - s.r <= w + 20 * u);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.clearRect(0, 0, w, h);
    g.globalAlpha = .96; g.fillStyle = DARK; g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'destination-out';
    for (const { x, y, r, alpha } of lit) {
      const pool = g.createRadialGradient(x, y, 0, x, y, r);
      for (const [at, a] of [[0, 1], [.14, 1], [.44, .5], [.72, .14], [1, 0]]) pool.addColorStop(at, `rgb(0 0 0 / ${a})`);
      g.globalAlpha = alpha; g.fillStyle = pool; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    g.globalCompositeOperation = 'source-over';
    for (const { x, y, r, alpha, color = '#dfe8ff', glow } of lit) {
      // What stands there colours the ice under it, and its beam a little.
      const pool = g.createRadialGradient(x, y, 0, x, y, .8 * r), tint = tinted(color, glow ? 1 : .75), foot = y + .2 * r;
      for (const [at, a] of [[0, .26], [.5, .12], [1, 0]]) pool.addColorStop(at, `rgb(${tint} / ${glow ? 1.6 * a : a})`);
      g.globalAlpha = alpha; g.fillStyle = pool; g.fillRect(x - r, y - r, 2 * r, 2 * r);
      if (glow) continue;
      const beam = g.createLinearGradient(0, lamp, 0, foot), white = tinted(color, .3);
      beam.addColorStop(0, `rgb(${white} / .3)`); beam.addColorStop(1, `rgb(${white} / .03)`);
      g.fillStyle = beam;
      g.beginPath(); g.moveTo(x - .15 * r, lamp); g.lineTo(x + .15 * r, lamp); g.lineTo(x + .536 * r, foot);
      g.quadraticCurveTo(x, y + .514 * r, x - .536 * r, foot); g.closePath(); g.fill();
    }
    g.globalAlpha = .95;
    // Only the annulus of a light needs a distance. Inside it the light is level, outside it contributes nothing.
    const pools = lit.map(({ x, y, r, alpha }) => ({ x, y, r, alpha, core: (.47 * r) ** 2 }));
    printDots(g, w, h, 1.6 * u, (px, py) => {
      let dark = 1;
      for (const { x, y, r, alpha, core } of pools) {
        if (1 - alpha >= dark) continue;
        const dx = px - x, dy = (py - y) * 1.1, d2 = dx * dx + dy * dy;
        if (d2 >= 4 * core) continue;
        dark = Math.min(dark, d2 <= core ? 1 - alpha : 1 - alpha * (2 - Math.hypot(dx, dy) / r / .47));
      }
      return dark;
    }, scale);
    g.globalAlpha = 1;
  }

  // The ubus of a finished pack jump and run off the page, `w` by `h`: up and down by turns when they are in a row.
  function scamper(ubus, { w, h }, speed = 1) {
    ubus.forEach((el, i) => {
      const x = el.offsetLeft - w / 2, y = el.offsetTop - h / 2, turn = i % 2 ? 1 : -1, way = Math.abs(y) < .1 * h ? turn : Math.sign(y), spin = 28 * turn;
      el.animate([
        { translate: '-50% -50%', rotate: '0deg', scale: 1, opacity: 1 }, { translate: '-50% -68%', rotate: `${-.35 * spin}deg`, scale: 1.12, opacity: 1, offset: .2 },
        { translate: `calc(-50% + ${1.1 * x - .14 * w * turn}px) calc(-50% + ${.7 * h * way}px)`, rotate: `${spin}deg`, scale: .62, opacity: 0 }
      ], { duration: 480 / speed, delay: i * 45 / speed, easing: 'cubic-bezier(.3, .1, .7, 1)', fill: 'forwards' });
    });
  }

  const sheet = document.getElementById('mint-stage');
  if (!sheet) return { paintLights, scamper };
  const { windowFrame, upright, still, sharpness, set } = ububallPanels;
  const $ = id => document.getElementById(id), canvas = $('mint-lights'), world = $('mint-world'), arena = document.querySelector('.arena-layout');
  const standard = ububallRink.STANDARD_SHOWN;
  const calm = () => still.matches || document.documentElement.hasAttribute('data-reduced');

  // ---- Where everything stands. The page has three shapes: `wide`, `low` for a phone on its side and `tall` for an upright
  // one. In each, `pack` is how wide a Bonus Pack's picture is, `q` one unit of a regular pack's, `picks` where those three
  // stand, `ubus(n)` where the ubus of a pack of `n` do and how close the camera gets to one (`z`), and `card` where that
  // one's card goes. `t` is one pixel of the big words' design, and `k` of the big key's. ----
  const row = (n, step, x, y) => Array.from({ length: n }, (_, i) => ({ x: x + (i - (n - 1) / 2) * step, y }));
  // Three packs side by side in `room`, no bigger than `most` units. Most are 220 units wide, but the twisted ends of a sweet
  // make it 426, and those may touch the next one's but never cover it.
  function abreast3(room, most, x, y) {
    const q = Math.min(most, room / 1072);
    return { q, picks: row(3, Math.min(440 * q, (room - 426 * q) / 2), x, y) };
  }
  // An upright screen has them two abreast, or zigzagging down it.
  const DOWN = { 1: [[0, 0]], 2: [[-.2, -.22], [.2, .22]], 3: [[-.2, -.32], [.2, 0], [-.2, .32]], 4: [[-.23, -.24], [.23, -.24], [-.23, .24], [.23, .24]], 5: [[-.25, -.34], [.25, -.34], [0, 0], [-.25, .34], [.25, .34]] };
  function place(page) {
    const base = windowFrame(page), { vw, vh, safe, nav } = page, up = upright.matches, top = up ? page.bar : base.head, cx = vw / 2;
    // A stack of Bonus Packs, tilted, reaches .37 of a picture up from its middle and .24 down.
    const stacked = (from, room, pack) => from + .585 * (room - .61 * pack) + .37 * pack;
    const abreast = (room, y) => n => n < 4 ? { d: Math.min(.13 * vw, .4 * room), z: 1.39, at: row(n, .26 * vw, cx, y) } : { d: Math.min(.38 * vw / (n - 1), .3 * room), z: .451 * (n - 1), at: row(n, .8 * vw / (n - 1), cx, y) };
    if (up) {
      const k = clamp(.86, Math.min(vw / 390, vh / 844), 1.5), edge = 12 * k, floor = vh - nav - 12 * k, key = { w: vw - 2 * edge, h: 88 * k }, line = 40 * k, shelf = floor - key.h - 12 * k - line;
      const first = top + 88 * k, room = shelf - 30 * k - first, cy = first + room / 2, pack = Math.min(1.07 * vw, 1.5 * room);
      // There is no big key while you pick a pack, so those three go further down.
      const deal = room + key.h + 12 * k, down = ([x, y]) => ({ x: cx + x * vw, y: cy + y * room });
      return { shape: 'tall', u: .56 * k, k: .56 * k, t: .52 * k, edge, right: edge, top, floor, key, line, shelf, cx, cy, pack, q: Math.min(vw / 460, deal / 600), picks: DOWN[3].map(([x, y]) => ({ x: cx + .65 * x * vw, y: first + deal * (.5 + .94 * y) })), lamp: top - 30 * k,
        ubus: n => ({ d: Math.min(.3 * vw, .25 * room), z: 1.5, at: DOWN[n]?.map(down) ?? row(n, .8 * vw / (n - 1), cx, cy) }), card: { w: vw - 16 * k, x: cx, y: cy } };
    }
    const low = vh - top < 480;
    if (low) {
      // The packs, 238 high, stand over the small key in the corner.
      const u = Math.max(base.u, .42), edge = Math.max(14, safe.side + 4), floor = vh - Math.max(12, safe.foot + 4), H = floor - top, side = clamp(150, .205 * vw, 230), pack = Math.min(1.42 * H, 1.1 * (vw - 2 * side)), cy = stacked(top, H, pack), mid = top + H / 2, key = clamp(58, .24 * H, 96), card = Math.min(1.5 * (H - 10), vw - 2 * side), line = Math.min(.1 * H, ((vw - card) / 2 - edge - 8) / 5.6);
      return { shape: 'low', u, k: key / 155, t: H / 760, edge, right: edge, top, floor, key: { w: side - edge, h: key }, line, shelf: floor - line, cx, cy, pack, ...abreast3(vw - 2 * edge, H / 390, cx, Math.min(mid + .04 * H, floor - 43 - 119 * H / 390)), lamp: -20,
        ubus: abreast(H, mid), card: { w: card, x: cx, y: mid } };
    }
    // The pack's five ubus and the gaps between them are 5.6 lines long, and end before the big key does.
    const u = Math.max(base.u, .56), edge = base.margin + 17 * u, floor = vh - 50 * u - safe.foot, H = floor - top, key = clamp(84, Math.min(.18 * H, .62 * (cx - edge - 460 * u)), 170), wide = 500 * key / 155, line = Math.min(76 * u, (cx - wide / 2 - edge - 34 * u) / 5.6);
    const room = H - key, pack = Math.min(1.105 * room, .62 * vw), cy = stacked(top, room, pack);
    return { shape: 'wide', u, k: key / 155, t: u, edge, right: base.margin + 3 * u, top, floor, key: { w: wide, h: key }, line, shelf: floor - line, cx, cy, pack, ...abreast3(vw - 2 * edge, H / 576, cx, cy + .02 * H), lamp: -40 * u,
      ubus: abreast(room, cy), card: { w: Math.min(.5 * vw, 1.5 * (room - 44 * u)), x: cx, y: top + room / 2 } };
  }

  // Fit the Standard frame, including both goals, between the header and the hint.
  // A sideways phone has the hint and keys down the sides instead.
  function fullRink(f, width) {
    const low = f.shape === 'low', tall = f.shape === 'tall';
    const bottom = low ? f.floor : f.floor - f.key.h - Math.max(32, 50 * f.u);
    const room = width - 2 * (f.edge + (low ? f.key.w : 0));
    const { w, h } = standard.frame, across = tall ? h : w, down = tall ? w : h;
    const s = Math.min(Math.max(1, room) / across, Math.max(1, bottom - f.top) / down);
    return { s, w: across * s, h: down * s, cy: (f.top + bottom) / 2, rotation: tall ? -Math.PI / 2 : 0 };
  }

  // ---- What is lit, and what the camera is on. Each light is { id, on, size, alpha, color, glow }: `on` is 'packs', or a regular
  // pack or an ubu by its number, as ['pack', i] or ['ubu', i, of how many], and `size` how wide the pool is next to a
  // usual one. The page sees point p of the stage at p * z + (x, y). ----
  let frame = null, lamps = [], shot = null, queued = 0, last = 0, pull = 0;
  const cam = { x: 0, y: 0, z: 1 };
  function spotOf({ on, size = 1, alpha = 1 }) {
    if (on === 'packs') return { x: frame.cx, y: frame.cy, r: .89 * frame.pack * size, alpha };
    const [kind, i, n] = on, at = kind === 'pack' ? { ...frame.picks[i], r: 300 * frame.q } : { ...frame.ubus(n).at[i], r: 1.9 * frame.ubus(n).d };
    return { x: at.x, y: at.y, r: at.r * size, alpha };
  }
  function aim() {
    if (!shot) return { x: 0, y: 0, z: 1 };
    const { at, z } = frame.ubus(shot.count), p = at[shot.index], { card } = frame;
    return { x: card.x - p.x * z, y: card.y - p.y * z, z };
  }
  // The page camera owns the arena. Leave .rink-wrap's portrait rotation and
  // .rink-stage's page transition to the game, including during a resize.
  function project() {
    const { cx, cy, rink, play } = frame, { x, y, z } = cam;
    const dy = (play.cy - cy) * pull, zoom = z + (play.s / rink.s - z) * pull;
    const home = z === 1 && !x && !y && !pull;
    world.style.transform = home ? '' : `matrix(${z}, 0, 0, ${z}, ${x}, ${y + dy})`;
    arena.style.transform = home ? '' : `translate(${cx * z + x - cx}px, ${cy * z + y - cy + dy}px) scale(${zoom})`;
    canvas.style.opacity = pull ? 1 - pull : '';
    sheet.classList.toggle('on-rink', pull === 1);
  }
  // The wrapper supplies the timing, including a grab partway through the move.
  // Its discs start in pack units and land in the same frame as the real boards.
  function rinkView(t, unit) {
    if (pull !== t && document.body.dataset.shot === 'mint') {
      pull = t;
      project();
    }
    const { play } = frame;
    return { scale: 1 + (play.s / unit - 1) * t, rotation: play.rotation * t };
  }
  function show() {
    const { x, y, z } = cam, { u, lamp, w, h } = frame, scale = sharpness();
    project();
    // Leaving resets the shared rink above, but the Mint no longer needs a light pass.
    if (!w || !h || document.body.dataset.shot !== 'mint') return;
    const g = canvas.getContext('2d');
    if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) { canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale); }
    g.setTransform(scale, 0, 0, scale, 0, 0);
    paintLights(g, { w, h, u, lamp, scale }, lamps.map(({ now, color, glow }) => ({ x: now.x * z + x, y: now.y * z + y, r: now.r * z, alpha: now.alpha, color, glow })));
  }
  window.addEventListener('ubu:screen', event => { if (event.detail !== 'mint') gpu?.shrink(); });
  function step(time) {
    queued = 0;
    if (!frame) return;
    const past = last ? clamp(1, time - last, 64) : 16, k = calm() ? 1 : 1 - Math.exp(-past / 95);
    last = time;
    let moving = false;
    const follow = (has, goal) => {
      for (const key in goal) {
        const gap = goal[key] - has[key];
        if (Math.abs(gap) > (key === 'alpha' || key === 'z' ? .003 : .4) && k < 1) { has[key] += gap * k; moving = true; } else has[key] = goal[key];
      }
    };
    follow(cam, aim());
    for (const lamp of lamps) follow(lamp.now, lamp.off ? { alpha: 0 } : spotOf(lamp));
    lamps = lamps.filter(lamp => !lamp.off || lamp.now.alpha);
    show();
    if (moving) queued = requestAnimationFrame(step); else last = 0;
  }
  const wake = () => { if (!queued && frame) queued = requestAnimationFrame(step); };
  // Everything goes straight to where it is going.
  function cut() {
    if (!frame) return;
    cancelAnimationFrame(queued); queued = last = 0;
    lamps = lamps.filter(lamp => !lamp.off);
    for (const lamp of lamps) lamp.now = spotOf(lamp);
    Object.assign(cam, aim());
    show();
  }
  // Light these and nothing else. New lights come up where they are, or with `out` they come out of the one that was on.
  function light(next, { out = false } = {}) {
    const start = out && frame && lamps.find(lamp => !lamp.off)?.now, had = new Map(lamps.map(lamp => [lamp.id, lamp]));
    for (const lamp of lamps) lamp.off = true;
    for (const { id, on = 'packs', size, alpha, color, glow } of next) {
      const lamp = had.get(id) ?? { id, now: null };
      Object.assign(lamp, { on, size, alpha, color, glow, off: false });
      if (frame) lamp.now ??= start ? { ...start } : { ...spotOf(lamp), alpha: 0 };
      if (!had.has(id)) lamps.push(lamp);
    }
    if (calm()) cut(); else wake();
  }
  // Go close to ubu `index` of `count`, or with nothing back out to the whole stage.
  function film(next = null, { now = false } = {}) {
    pull = 0;
    shot = next;
    if (now || calm()) cut(); else wake();
  }

  // Put what is on the stage in its place.
  function stand() {
    if (!frame) return;
    const ubus = [...$('mint-ubus').children], { at, d } = frame.ubus(ubus.length || 1);
    ubus.forEach((el, i) => set(el, { x: at[i].x, y: at[i].y, size: d }));
    [...$('pack-choices').children].forEach((el, i) => set(el, { x: frame.picks[i].x, y: frame.picks[i].y }));
  }
  // Size the stage before the panel renderer measures the words and cuts the keys.
  function placed({ frame: f }, moving) {
    if (moving || frame === f) return;
    sheet.dataset.shape = f.shape;
    set(sheet, { 'play-w': f.play.w, 'play-h': f.play.h });
    set(sheet, { u: f.u, k: f.k, t: f.t, q: f.q, 'open-q': f.open, edge: f.edge, right: f.right, top: f.top, floor: f.floor, line: f.line, shelf: f.shelf, 'key-w': f.key.w, 'key-h': f.key.h, cx: f.cx, cy: f.cy, pack: f.pack, 'card-w': f.card.w, 'card-x': f.card.x, 'card-y': f.card.y });
  }
  function after(f, moving) {
    if (moving) return;
    if (frame !== f) {
      frame = f;
      for (const lamp of lamps) lamp.now ??= spotOf(lamp);
      stand(); cut();
    } else stand();
  }
  // Only these controls have fitted words or cut keys. Swapping card art and removing reveal
  // layers must not trigger another measurement of the board.
  const controls = [$('mint'), $('prev-ubu'), $('next-ubu'), $('pause-reveal'), $('reveal-fav'), $('edition-actions'), $('signed-out-panel')];
  ububallPanels.add({ name: 'mint', watch: controls, shown: () => document.body.dataset.shot === 'mint', pieces: () => ({}), also: () => [sheet], panHost: sheet, placed, after,
    place(page) {
      // Close enough that the centre circle is bigger than the packs, and there is ice under the whole window however far
      // the camera goes.
      const f = place(page), s = Math.max(5.1 * f.pack / 786, page.vh / 300, page.vw / 520), close = { w: Math.max(44, 60 * f.u), h: Math.max(38, 52 * f.u) };
      const w = (standard.right - standard.left) * s, h = (standard.bottom - standard.top) * s;
      return { ...f, w: page.vw, h: page.vh, play: fullRink(f, page.vw), open: Math.min(1.25 * f.q, .96 * page.vw / 570), lip: 11 * f.u, foot: 0, close: { ...close, x: page.vw - f.right - close.w, y: f.top + (f.shape === 'wide' ? 26 * f.u : 8) },
        rink: { x: f.cx - w / 2, y: f.cy - h / 2, w, h, corner: standard.corner * s, s, cy: f.cy } };
    } });

  return { paintLights, scamper, light, film, stand, rinkView, get frame() { return frame; } };
})();
