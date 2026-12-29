/* Ubu voice preview, collision chimes, pack opening foley, and coin/sizzle effects. */
'use strict';
const { decaySeconds, parseVoiceInfo } = require('./theory.js');
const { panFromField, getPan, routePanner, getAudioContext, sharedChains, createMasterChain, superPlayback, getActivePlayback, setActivePlayback, isOfflineContext, stopAll, getAudioMode } = require('./buses.js');
const { playTone, strike, grainNoise, noiseGrain, blip } = require('./synth.js');
const { playFoley } = require('./pack-foley.js');
const contactSounds = new Set(['crack','bump','slide','splat','tear','wrap','rustle']);
function playVoice(voice, customCtx = null, options = {}) {
  if (!options.overlap) stopAll();
  const ctx = customCtx || getAudioContext();
  if (!ctx) return { stop() {} };

  const parsed = parseVoiceInfo(voice);
  const master = createMasterChain(ctx, null, parsed.decaySeconds * 1.5 + 0.1);
  const dest = routePanner(ctx, master, options);
  const now = ctx.currentTime;
  const volume = options.volume ?? 1.0;

  // A friendly signature voice chirp / call
  const toneHandle = playTone(ctx, dest, {
    instrument: parsed.instrumentIndex,
    freq: parsed.rootFreq,
    startTime: now,
    duration: parsed.decaySeconds,
    decay: parsed.decaySeconds,
    timbreMod: parsed.timbreMod,
    pitchBend: 2.5, // subtle upward scoop into pitch gives personality!
    volume,
    cleanupNode: dest !== master ? dest : null
  });

  const handle = {
    stop() {
      toneHandle.stop();
      if (getActivePlayback() === handle) setActivePlayback(null);
    }
  };
  if (!options.overlap) setActivePlayback(handle);
  return handle;
}

function playCollision(voice, options = {}) {
  const ctx = options.ctx || getAudioContext();
  if (!ctx) return { stop() {} };

  const parsed = parseVoiceInfo(voice);
  const master = createMasterChain(ctx, null, Math.min(parsed.decaySeconds, 0.22) * 1.5 + 0.1);
  const dest = routePanner(ctx, master, options);
  const now = ctx.currentTime;
  const volume = Math.max(0.05, Math.min(1.0, options.volume ?? 1.0));

  // Collision sound: snappy, responsive impact chirp with scaled loudness
  const duration = Math.min(parsed.decaySeconds, 0.22);
  const toneHandle = playTone(ctx, dest, {
    instrument: parsed.instrumentIndex,
    freq: parsed.rootFreq,
    startTime: now,
    duration: duration,
    decay: duration,
    timbreMod: parsed.timbreMod,
    pitchBend: 1.8,
    volume,
    soft: 0.005,
    cleanupNode: dest !== master ? dest : null
  });
  return toneHandle;
}

// Impact envelope: a 3 ms rise instead of an instant start, then the usual quick decay.

function playBallHit(options = {}) {
  const ctx = options.ctx || getAudioContext();
  if (!ctx) return;
  const snap = Boolean(options.snap);
  const poke = Boolean(options.poke);
  const pokeFrac = snap ? 0 : Math.max(0, Math.min(1, options.pokeFrac !== undefined ? (Number(options.pokeFrac) || 0) : (poke ? 0.85 : 0)));
  const tape = Boolean(options.tape) && !snap;
  const graze = snap ? 0 : Math.max(0, Math.min(1, Number(options.graze) || 0));
  const square = Math.max(0, 1 - graze * 0.88);
  const skim = Math.max(0, (graze - 0.30) / 0.70);
  const coreWeight = Math.max(0.38, 1 - 0.58 * pokeFrac);
  const master = createMasterChain(ctx, null, snap ? 0.12 : (tape ? 0.105 : 0.098));
  const dest = routePanner(ctx, master, options);
  const now = ctx.currentTime;
  const volume = Math.max(0.04, Math.min(1.0, options.volume ?? 0.8));

  // Teammate Tape-to-Tape reception: warm, cupped composite-blade "thup" pocket catch
  if (tape) {
    const cup = ctx.createOscillator(), cupGain = ctx.createGain();
    cup.type = 'triangle';
    cup.frequency.setValueAtTime(184 + 22 * square, now);
    cup.frequency.exponentialRampToValueAtTime(86, now + 0.054);
    strike(cupGain, (0.28 + 0.36 * square) * coreWeight * volume, now, now + 0.060, 0.002);
    cup.connect(cupGain); cupGain.connect(dest);
    cup.start(now); cup.stop(now + 0.072);

    const pocket = ctx.createOscillator(), pFilter = ctx.createBiquadFilter(), pGain = ctx.createGain();
    pocket.type = 'triangle';
    pocket.frequency.setValueAtTime(590, now);
    pocket.frequency.exponentialRampToValueAtTime(285, now + 0.032);
    pFilter.type = 'bandpass';
    pFilter.Q.setValueAtTime(2.5, now);
    pFilter.frequency.setValueAtTime(540, now);
    strike(pGain, 0.28 * volume, now, now + 0.036, 0.0015);
    pocket.connect(pFilter); pFilter.connect(pGain); pGain.connect(dest);
    pocket.start(now); pocket.stop(now + 0.045);

    noiseGrain(ctx, dest, now, 0.022, {
      type: 'bandpass', freq: 1220, to: 640, q: 2.2,
      level: 0.20 * volume
    });
    if (pokeFrac > 0.12) {
      blip(ctx, dest, now, 0.017, 1380 + 360 * pokeFrac, 880, (0.09 + 0.10 * pokeFrac) * volume);
    }
    return;
  }

  // 1. Center-of-mass vulcanized puck body (strong on flush body-core hits, thins on toe-pokes & grazes)
  if (square > 0.08) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const startHz = snap ? 285 : (224 + 26 * square + 42 * pokeFrac);
    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(76 + 18 * (1 - square) + 28 * pokeFrac, now + 0.048);
    strike(gain, (0.14 + 0.58 * square) * coreWeight * volume, now, now + (0.042 + 0.028 * square * coreWeight));
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.08);

    // Flush body-core sweet-spot chest punch (absent when toe-poking out on the Reach ring)
    if (!snap && pokeFrac < 0.12 && square > 0.58) {
      const sweet = (1 - pokeFrac / 0.12) * ((square - 0.58) / 0.42);
      const punch = ctx.createOscillator(), punchGain = ctx.createGain();
      punch.type = 'sine';
      punch.frequency.setValueAtTime(146, now);
      punch.frequency.exponentialRampToValueAtTime(62, now + 0.046);
      strike(punchGain, 0.28 * sweet * volume, now, now + 0.052, 0.0012);
      punch.connect(punchGain); punchGain.connect(dest);
      punch.start(now); punch.stop(now + 0.062);
    }

    // Dry woody/stick-face tap attack transient on square contacts
    const tap = ctx.createOscillator(), tapGain = ctx.createGain();
    tap.type = 'sine';
    tap.frequency.setValueAtTime(940 + 180 * square + 220 * pokeFrac, now);
    tap.frequency.exponentialRampToValueAtTime(215 + 90 * pokeFrac, now + 0.012);
    strike(tapGain, 0.34 * square * (0.72 + 0.28 * coreWeight) * volume, now, now + 0.015);
    tap.connect(tapGain);
    tapGain.connect(dest);
    tap.start(now);
    tap.stop(now + 0.022);

    noiseGrain(ctx, dest, now, 0.015, {
      freq: 1580 + 380 * pokeFrac, to: 660 + 240 * pokeFrac, q: 1.9,
      level: 0.22 * square * volume
    });
  }

  // 2. Thin sideways edge "shik" when clipping/grazing the ball tangentially
  if (skim > 0.04) {
    const shikDur = 0.026 + 0.016 * skim;
    const src = ctx.createBufferSource(), band = ctx.createBiquadFilter(), gain = ctx.createGain();
    src.buffer = grainNoise(ctx);
    band.type = 'bandpass';
    band.Q.setValueAtTime(3.1 + 0.9 * skim, now);
    band.frequency.setValueAtTime(2450 + 550 * skim, now);
    band.frequency.exponentialRampToValueAtTime(4200 + 600 * skim, now + shikDur * 0.42);
    band.frequency.exponentialRampToValueAtTime(1850, now + shikDur);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.38 * skim * volume, now + 0.0025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + shikDur);
    src.connect(band);
    band.connect(gain);
    gain.connect(dest);
    src.start(now, Math.random() * 0.75);
    src.stop(now + shikDur + 0.015);

    noiseGrain(ctx, dest, now + 0.002, 0.020, {
      type: 'highpass', freq: 3800, to: 2900, q: 1.3,
      level: 0.18 * skim * volume
    });
  }

  // 3. Progressive outstretched Reach toe-poke click (scales smoothly in pitch & brightness with pokeFrac)
  if ((poke || pokeFrac > 0.08) && !snap) {
    const pf = Math.max(0.25, pokeFrac || 0.85);
    blip(ctx, dest, now, 0.018, 1420 + 480 * pf, 880 + 240 * pf, (0.10 + 0.14 * pf) * volume);
    if (pf > 0.45) {
      noiseGrain(ctx, dest, now, 0.011, {
        type: 'bandpass', freq: 2950 + 650 * pf, to: 1850, q: 3.0,
        level: 0.14 * pf * volume
      });
    }
  }

  if (snap) {
    const crack = ctx.createOscillator(), crackGain = ctx.createGain();
    crack.type = 'sine';
    crack.frequency.setValueAtTime(1150, now);
    crack.frequency.exponentialRampToValueAtTime(260, now + 0.042);
    strike(crackGain, 0.45 * volume, now, now + 0.048);
    crack.connect(crackGain);
    crackGain.connect(dest);
    crack.start(now);
    crack.stop(now + 0.055);
    noiseGrain(ctx, dest, now, 0.028, { freq: 2900, to: 1100, q: 1.8, level: 0.42 * volume });
  }
}

// Bright, buoyant C-major chime jingle for Charged ubu reveals (C5 -> G5 -> C6 -> E6).
// Voiced an octave below and stereo-panned opposite the high C7-E7-G7 Material sparkle jingle
// so both interlock cleanly when an ubu is both Charged and Special Material.
function playChargedJingle(ctx, dest, start) {
  const notes = [
    [0.000, 523.25, 0.15, 0.16, 0.22],
    [0.060, 783.99, 0.15, 0.15, -0.18],
    [0.120, 1046.50, 0.17, 0.15, 0.14],
    [0.195, 1318.51, 0.28, 0.14, 0]
  ];
  for (const [offset, freq, dur, level, pan] of notes) {
    const t = start + offset;
    const cleanup = [];
    const out = routePanner(ctx, dest, { pan }, cleanup);

    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(freq * 0.985, t);
    body.frequency.exponentialRampToValueAtTime(freq, t + 0.012);
    strike(bodyGain, level, t, t + dur);
    body.connect(bodyGain);
    bodyGain.connect(out);

    const sheen = ctx.createOscillator();
    const sheenGain = ctx.createGain();
    sheen.type = 'sine';
    sheen.frequency.setValueAtTime(freq * 2, t);
    strike(sheenGain, level * 0.26, t, t + dur * 0.65);
    sheen.connect(sheenGain);
    sheenGain.connect(out);

    body.onended = () => {
      body.disconnect();
      bodyGain.disconnect();
      sheen.disconnect();
      sheenGain.disconnect();
      for (const node of cleanup) node.disconnect();
    };
    body.start(t);
    sheen.start(t);
    body.stop(t + dur + 0.02);
    sheen.stop(t + dur * 0.65 + 0.02);
  }
}

// Short accents over the pack's two opening notes, in the same order as the visual reveals.
function materialAccent(ctx, master, t, key, level) {
  const tone = (delay, length, from, to, pan = 0) =>
    blip(ctx, master, t + delay, length, from, to, level, pan);
  const noise = (delay, length, freq, to, q) =>
    noiseGrain(ctx, master, t + delay, length, { freq, to, q, level: level * 1.4 });
  if (key === 'kintsugi') {
    noise(0, .045, 3900, 1300, 1.3);
    tone(.09, .39, 1568, 1568);
    tone(.13, .31, 2349, 2351, .22);
  } else if (key === 'starfield') {
    [1046, 1568, 2093, 2637].forEach((f, i) => tone(i * .078, .29, f, f * 1.008, i * .35 - .52));
  } else if (key === 'lava') {
    tone(0, .45, 135, 46);
    noise(.02, .49, 460, 109, .8);
    noise(.19, .25, 4100, 1900, 1);
  } else if (key === 'circuitry') {
    [659, 988, 1318, 1976].forEach((f, i) => tone(i * .061, .054, f, f * 1.18, i % 2 ? .3 : -.3));
  } else if (key === 'frosted') {
    noise(0, .43, 3700, 9400, 3);
    [3136, 3951, 4699].forEach((f, i) => tone(i * .092, .16, f, f * .97, .34 - i * .34));
  } else if (key === 'metallic') {
    noise(0, .35, 1250, 8100, 4);
    tone(.2, .35, 1980, 1976, .18);
    tone(.2, .14, 4150, 4140, .24);
  } else if (key === 'glossy') {
    tone(.02, .38, 523, 1046, -.14);
    tone(.23, .23, 1568, 1568, .14);
  } else if (key === 'iridescent') {
    tone(0, .56, 659, 1318, -.4);
    tone(.06, .53, 1568, 784, .4);
  } else if (key === 'holographic') {
    [1046, 1318, 1568, 2093, 2637].forEach((f, i) => tone(.08 + i * .043, .105, f, f * 1.06, i * .33 - .66));
  } else if (key === 'pearlescent') {
    tone(0, .58, 523, 523, -.15);
    tone(.14, .46, 784, 785, .15);
    tone(.27, .33, 1046, 1046);
  } else if (key === 'opalescent') {
    [784, 1318, 1046, 1976, 1568].forEach((f, i) => tone(i * .084, .2, f * .95, f, i % 2 ? .36 : -.36));
  } else if (key === 'lacquered') {
    noise(0, .16, 2300, 9100, 2);
    noise(.18, .14, 3400, 11200, 2);
  } else if (key === 'damascus') {
    [0, .1, .2].forEach((delay, i) => noise(delay, .2, 620 + 320 * i, 3300 + 900 * i, 5));
    tone(.4, .23, 2637, 2637);
  } else if (key === 'hammered-metal') {
    noise(0, .054, 4400, 400, 1);
    tone(0, .12, 215, 68);
    tone(.012, .48, 1175, 1165);
    tone(.014, .29, 2960, 2940);
  } else if (key === 'crystalline') {
    [1318, 1568, 1976, 2637, 3136].forEach((f, i) => tone(i * .064, .14, f, f, i * .23 - .46));
    tone(.4, .24, 3951, 3951);
  } else if (key === 'marble') {
    noise(0, .4, 680, 3400, 3);
    tone(.07, .39, 392, 784, -.18);
    tone(.28, .29, 1175, 1175, .18);
  } else if (key === 'granite') {
    for (let i = 0; i < 8; i++) noise(i * .039, .035, 1600 + (i * 1901) % 4000, 720, 3);
    tone(.29, .13, 2637, 2637, -.36);
    tone(.42, .14, 3136, 3136, .36);
  } else if (key === 'sandstone') {
    noise(0, .55, 880, 5300, .65);
    noise(.15, .4, 6500, 1100, 1.4);
  } else if (key === 'terrazzo') {
    [784, 1046, 1318, 1568].forEach((f, i) => {
      const at = .26 + i * .064;
      noise(at, .042, 3800, 580, 2);
      tone(at, .09, f, f * .92, i * .25 - .38);
    });
  } else if (key === 'obsidian') {
    tone(0, .28, 165, 55);
    noise(.16, .12, 2100, 9000, 4);
    tone(.21, .36, 3136, 3108);
    tone(.22, .18, 4699, 4685, .25);
  } else if (key === 'quartz') {
    [1046, 1568, 2093].forEach((f, i) => tone(.08 * i, .32, .78 * f, f, .35 * (i - 1)));
    tone(.34, .31, 3136, 3136);
  } else if (key === 'woodgrain') {
    noise(0, .053, 1480, 240, 1.6);
    tone(0, .093, 392, 228);
    tone(.013, .075, 784, 704);
    noise(.1, .41, 2100, 530, 1.1);
  } else if (key === 'velvet') {
    noise(0, .38, 460, 2000, .75);
    noise(.19, .36, 1650, 330, .95);
  } else if (key === 'satin') {
    noise(.02, .45, 2400, 8100, 1.7);
    tone(.085, .48, 659, 988, .2);
  } else if (key === 'plush') {
    tone(0, .12, 220, 95);
    noise(.13, .23, 1200, 260, .6);
    tone(.15, .2, 294, 627);
  } else if (key === 'leather' || key === 'denim') {
    const leather = key === 'leather';
    if (leather) {
      tone(0, .19, 147, 66);
      noise(0, .21, 730, 260, 1.8);
    } else {
      noise(0, .19, 3200, 1400, 2);
      noise(.08, .18, 1100, 3700, 2);
    }
    for (let i = 0; i < 6; i++) {
      const at = (leather ? .08 : .21) + i * (leather ? .078 : .06);
      noise(at, .03, leather ? 1450 : 3100, 610, 3);
      tone(at, .026, i % 2 ? 450 : 580, 205, (i - 2.5) * .13);
    }
  } else if (key === 'carbon-fiber') {
    noise(0, .19, 3700, 480, 5);
    noise(.09, .21, 4600, 510, 4);
    tone(.29, .06, 428, 112);
    noise(.31, .25, 1450, 8800, 3);
  } else if (key === 'bubbled') {
    tone(.01, .18, 360, 710);
    tone(.39, .076, 640, 1920, -.32);
    tone(.53, .066, 825, 2475, .32);
  } else if (key === 'crackle') {
    [0, .044, .12, .14, .23, .26, .29, .38].forEach((at, i) => noise(at, .038, 8200 - 530 * i, 1200, 2));
    tone(.28, .24, 2800, 2760);
  } else if (key === 'mosaic') {
    for (let i = 0; i < 10; i++) {
      const at = i * .044;
      noise(at, .033, 2100 + 170 * i, 640, 4);
      tone(at, .046, 587 + i * 76, 440 + i * 55, i * .1 - .45);
    }
  } else if (key === 'liquid') {
    tone(.075, .135, 356, 1396);
    noise(.094, .24, 4200, 680, .8);
    tone(.22, .115, 740, 1760, -.31);
    tone(.29, .096, 988, 2093, .31);
  }
}

function playPack(kind, options = {}) {
  const ctx = options.ctx || getAudioContext();
  if (!ctx) return;
  if (contactSounds.has(kind)) return playFoley(ctx, kind, options);
  const hasJingle = kind === 'charge' || Boolean(options.charged || options.material);
  const textures = kind === 'reveal' ? options.textures : null;
  const hold = textures?.length ? .9 + .16 * (textures.length - 1) : kind === 'scamper' || hasJingle ? .74 : .44;
  const master = createMasterChain(ctx, null, hold);
  if (!sharedChains.has(ctx) && hasJingle) {
    master.frequency.setValueAtTime(16000, ctx.currentTime);
  }
  const now = ctx.currentTime;
  if (kind === 'deal') {
    for (let i = 0; i < 3; i++) {
      const pan = (i - 1) * 0.5, landAt = now + i * 0.12;
      noiseGrain(ctx, master, landAt, 0.09, { freq: 2600, to: 900, level: 0.5, pan });
    }
  } else if (kind === 'pick') {
    blip(ctx, master, now, 0.14, 420, 940, 0.45);
    noiseGrain(ctx, master, now, 0.05, { freq: 3200, to: 1800, level: 0.25 });
  } else if (kind === 'charge') {
    playChargedJingle(ctx, master, now);
  } else if (kind === 'reveal') {
    blip(ctx, master, now, 0.11, 520, 1040, 0.28);
    blip(ctx, master, now + 0.055, 0.16, 780, 1320, 0.2);
    noiseGrain(ctx, master, now, 0.04, { freq: 4200, to: 2400, level: 0.12 });
    if (options.charged) playChargedJingle(ctx, master, now + 0.075);
    if (textures?.length) {
      const level = (options.charged ? .066 : .095) / Math.sqrt(textures.length);
      textures.forEach((key, i) => materialAccent(ctx, master, now + .16 + i * .16, key, level));
    } else if (options.material) {
      [[1568, 2093, -0.25], [1976, 2637, 0.2], [2349, 3136, 0]].forEach(([f0, f1, pan], idx) => {
        const t = now + 0.075 + idx * 0.05;
        blip(ctx, master, t, 0.13, f0, f1, 0.13 - idx * 0.02, pan);
        noiseGrain(ctx, master, t, 0.024, { freq: 6800, to: 9200, q: 3.2, level: 0.075, pan });
      });
    }
  } else if (kind === 'scamper') {
    const n = Math.max(1, Math.min(5, options.count || 5));
    for (let i = 0; i < n; i++) {
      const t = now + i * 0.055, pan = n > 1 ? (i / (n - 1) - 0.5) * 1.2 : 0;
      blip(ctx, master, t, 0.065, 480 + i * 75, 880 + i * 110, 0.22, pan);
      noiseGrain(ctx, master, t + 0.015, 0.035, { freq: 3400, to: 1600, level: 0.16, pan });
    }
  }
}

// Pack openings, scheduled from the moment the unwrap animation starts so each sound lands on
// its visual step. Phases are fractions of the animation and match pack-scene.js; activity in a
// phase follows its smoothstep speed, which peaks halfway through.
function playUnwrap(type, seconds, options = {}) {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  const ctx = options.ctx || getAudioContext();
  if (!ctx) return;
  const master = createMasterChain(ctx, null, Math.max(seconds, 0.95) + 0.3);
  // Foil and wet crackle live up to 12 kHz; open a private chain's usual 7.5 kHz softening.
  if (!sharedChains.has(ctx)) master.frequency.setValueAtTime(16000, ctx.currentTime);
  const now = ctx.currentTime + 0.02;
  const at = fraction => now + Math.max(0, fraction - (options.from || 0)) * seconds;
  const rand = (low, high) => low + Math.random() * (high - low);
  // Scatter grains through a phase at up to `rate` per second, densest where the motion is fastest.
  const scatter = (from, to, rate, make) => {
    const step = 0.005;
    for (let t = at(from); t < at(to); t += step) {
      const x = (t - at(from)) / (at(to) - at(from)), speed = 4 * x * (1 - x);
      if (Math.random() < rate * speed * step) make(t, speed);
    }
  };
  if (type === 'plastic') {
    // Cellophane: a sprinkle of soft crinkles as the twisted ends unwind, and a few more as the
    // film peels back. Lower, broader grains keep it gentle rather than sharp.
    const crinkle = (t, speed) => noiseGrain(ctx, master, t, rand(0.008, 0.018), {
      freq: rand(1800, 4200), q: rand(1, 2.5), level: rand(0.2, 0.42) * (0.6 + speed * 0.4), pan: rand(-0.4, 0.4)
    });
    scatter(0.08, 0.38, 20, crinkle);
    scatter(0.62, 0.85, 16, crinkle);
  } else if (type === 'booster') {
    // The loaded crimp springs apart in one snap, followed by escaping air.
    const pop = at(.155);
    blip(ctx, master, pop, .09, rand(350, 410), 125, .29);
    noiseGrain(ctx, master, pop, .024, { freq: rand(3200, 4500), q: .9, level: .22 });
    noiseGrain(ctx, master, pop + .014, .24, { freq: 2400, to: 650, q: .65, level: .115 });
    scatter(.19, .33, 35, (t, speed) => noiseGrain(ctx, master, t, rand(.004, .013), {
      freq: rand(2600, 5500), q: 1.4, level: .13 * speed, pan: rand(-.35, .35)
    }));
  } else if (type === 'foil') {
    // Foil, modelled on a recording of thin foil: one quick rip of very bright, fluttering hiss
    // (most energy 3-12 kHz) with tiny crackles riding on it, about fifty a second.
    const start = at(0.14), length = 0.32;
    for (let t = start; t < start + length; t += 0.012) {
      const x = (t - start) / length, swell = Math.sin(Math.PI * x) ** 0.7;
      noiseGrain(ctx, master, t, 0.016, { freq: rand(6000, 9500), q: 0.7, level: 0.09 * swell * rand(0.4, 1) });
    }
    for (let t = start; t < start + length; t += rand(0.012, 0.034)) {
      const x = (t - start) / length;
      noiseGrain(ctx, master, t, rand(0.002, 0.005), { freq: rand(4000, 11000), q: rand(1, 2.5), level: rand(0.09, 0.24) * Math.sin(Math.PI * x) ** 0.5, pan: rand(-0.3, 0.3) });
    }
  } else if (type === 'blob') {
    // Blob, modelled on a recording of squished slime: one wet squelch as the goo stretches.
    // Real squishes are bright, not boomy (most energy 1.5-8 kHz): a dense cluster of tiny
    // pops, thin-film bubbles bursting as short rising chirps among wet crackles, swelling in
    // a few uneven lumps. Then a bubbly bloop as each lobe becomes an ubu.
    const start = at(0.14), length = 0.75;
    const lumps = [0.15, 0.45, 0.75].map(centre => centre + rand(-0.06, 0.06));
    const density = x => lumps.reduce((sum, c) => sum + Math.exp(-(((x - c) / 0.11) ** 2)), 0);
    for (let t = start; t < start + length; t += 0.003) {
      const x = (t - start) / length, d = Math.min(1, density(x));
      if (Math.random() > d * 0.3) continue;
      const pan = rand(-0.3, 0.3);
      if (Math.random() < 0.55) {
        const pitch = rand(1400, 4200);
        blip(ctx, master, t, rand(0.004, 0.01), pitch, pitch * rand(1.3, 1.8), rand(0.04, 0.11) * d, pan);
      } else {
        noiseGrain(ctx, master, t, rand(0.003, 0.008), { freq: rand(1800, 9500), q: rand(1.5, 4), level: rand(0.08, 0.2) * d, pan });
      }
    }
    for (let i = 0; i < 5; i++) blip(ctx, master, at(0.67 + i * 0.03), 0.09, 320, 640, 0.22, (i - 2) * 0.3);
  } else if (type === 'gumball') {
    // Gumball capsule: a light ratchet of clicks as the dome twists, a hollow pop as it comes
    // apart, and a soft rattle as the gumballs jump.
    if (!options.from) for (let i = 0; i < 9; i++) noiseGrain(ctx, master, at(0.06 + i * 0.03), 0.003, { freq: 3200, q: 3, level: 0.14 });
    blip(ctx, master, at(0.35), 0.08, 260, 680, 0.28);
    noiseGrain(ctx, master, at(0.35), 0.03, { freq: 1800, q: 1, level: 0.12 });
    [0.4, 0.43, 0.47, 0.5].forEach(fraction => blip(ctx, master, at(fraction), 0.02, rand(900, 1200), rand(700, 850), 0.07, rand(-0.3, 0.3)));
  } else if (type === 'egg') {
    // Egg hatching (after the player's taps): the shell gives with a little crunch and the cap
    // pops off.
    for (let i = 0; i < 5; i++) noiseGrain(ctx, master, at(0.01) + i * 0.012, 0.003, { freq: rand(2600, 5200), q: 2, level: 0.16, pan: rand(-0.3, 0.3) });
    blip(ctx, master, at(0.06), 0.07, 300, 620, 0.2);
  } else if (type === 'gift') {
    // Gift box: a soft satin slide as the ribbon slips off, then a papery pop as the lid lifts.
    if (!options.from) noiseGrain(ctx, master, at(0.05), 0.24 * seconds, { freq: 1400, to: 2600, q: 0.9, level: 0.05 });
    blip(ctx, master, at(0.29), 0.09, 180, 420, 0.26);
    noiseGrain(ctx, master, at(0.29), 0.05, { freq: 900, q: 1, level: 0.12, type: 'lowpass' });
  } else if (type === 'cookie') {
    // Fortune cookie: a short, crisp crunch as it snaps, a few crumbs, and the soft flick of the
    // fortune slip unrolling.
    for (let i = 0; i < 16; i++) noiseGrain(ctx, master, at(0.27) + rand(0, 0.07), rand(0.002, 0.006), { freq: rand(800, 3500), q: 1, level: rand(0.18, 0.36), pan: rand(-0.3, 0.3) });
    for (let i = 0; i < 5; i++) noiseGrain(ctx, master, at(rand(0.3, 0.45)), 0.003, { freq: rand(2500, 4500), q: 2, level: 0.08, pan: rand(-0.5, 0.5) });
    noiseGrain(ctx, master, at(0.32), 0.18, { freq: 2200, to: 1500, q: 0.8, level: 0.04 });
  } else if (type === 'envelope') {
    // Envelope: the wax seal cracks with a small snap, the paper flap swishes open, and the card
    // slides out.
    blip(ctx, master, at(0.07), 0.03, 900, 500, 0.12);
    for (let i = 0; i < 6; i++) noiseGrain(ctx, master, at(0.07) + rand(0, 0.04), 0.003, { freq: rand(1500, 4000), q: 1.5, level: 0.16 });
    noiseGrain(ctx, master, at(0.2), 0.2 * seconds, { freq: 1200, to: 2200, q: 0.9, level: 0.04 });
    noiseGrain(ctx, master, at(0.4), 0.18 * seconds, { freq: 2500, to: 1800, q: 0.9, level: 0.035 });
  }
}

// Coin tinks: each strike is a bright, inharmonic metal ping. 'flick' throws the coin;
// 'land' rattles it to rest with quickening, fading bounces.
function playCoin(kind = 'land', options = {}) {
  const ctx = options.ctx || getAudioContext();
  if (!ctx) return;
  const master = createMasterChain(ctx, null, 0.4);
  const now = ctx.currentTime;
  const base = kind === 'flick' ? 2600 : 2300;
  const hits = kind === 'flick' ? [[0, 0.5]] : [[0, 0.7], [0.13, 0.38], [0.22, 0.2], [0.28, 0.1]];
  for (const [at, level] of hits) {
    for (const [ratio, part, decay] of [[1, 1, 0.2], [2.76, 0.42, 0.09], [5.4, 0.18, 0.05]]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + at;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * ratio, start);
      strike(gain, 0.5 * level * part, start, start + decay + 0.02);
      osc.connect(gain);
      gain.connect(master);
      osc.start(start);
      osc.stop(start + decay + 0.05);
    }
  }
}

// A burning ball: a faint, narrow hiss with sparse little fire pops.
function playSizzle(options = {}) {
  const volume = Number.isFinite(options.volume) ? Math.max(0, options.volume) : 1;
  if (!volume) return { stop() {}, setPan() {} };
  const ctx = options.ctx || getAudioContext();
  if (!ctx) return { stop() {}, setPan() {} };
  const cleanup = [], master = createMasterChain(ctx, cleanup);
  const bounds = options.bounds ?? options.rink;
  const hiss = ctx.createBufferSource(), band = ctx.createBiquadFilter(), level = ctx.createGain();
  const output = ctx.createGain();
  hiss.buffer = grainNoise(ctx); hiss.loop = true;
  band.type = 'bandpass'; band.frequency.value = 1100; band.Q.value = 1.2;
  level.gain.value = 0.035;
  output.gain.setValueAtTime(0, ctx.currentTime);
  output.gain.linearRampToValueAtTime(volume, ctx.currentTime + 0.12);
  hiss.connect(band); band.connect(level); level.connect(output);
  let panner = null;
  const initialPan = getPan(options);
  if (ctx.createStereoPanner) {
    panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(initialPan, ctx.currentTime);
    output.connect(panner);
    panner.connect(master);
    cleanup.push(panner);
  } else {
    output.connect(master);
  }
  hiss.onended = () => {
    for (const node of [hiss, band, level, output, ...cleanup]) node.disconnect();
  };
  hiss.start(ctx.currentTime, Math.random() * 0.9);
  let crackles;
  const scheduledCrackles = [];
  const isOffline = isOfflineContext(ctx);
  const scheduleCrackle = (time) => {
    const count = Math.random() < 0.15 ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const isPop = Math.random() < 0.25;
      const start = time + k * (0.012 + Math.random() * 0.025);
      const len = isPop ? 0.025 : 0.009;
      const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
      source.buffer = grainNoise(ctx);
      filter.type = 'bandpass'; filter.Q.value = 1.4;
      filter.frequency.value = isPop ? 900 : 2400;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime((isPop ? 0.16 : 0.1) * (0.8 + Math.random() * 0.4), start + 0.001);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + len);
      source.connect(filter); filter.connect(gain); gain.connect(output);
      source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
      source.start(start, Math.random() * 0.8); source.stop(start + len + 0.01);
      if (isOffline) scheduledCrackles.push({ source, start });
    }
  };
  if (isOffline) {
    let t = ctx.currentTime + 0.06;
    const end = ctx.currentTime + (options.duration || 10);
    while (t < end) {
      scheduleCrackle(t);
      t += 0.18 + Math.random() * 0.3;
    }
  } else {
    const crackle = () => {
      scheduleCrackle(ctx.currentTime);
      crackles = setTimeout(crackle, 180 + Math.random() * 300);
    };
    crackles = setTimeout(crackle, 60);
  }
  const handle = {
    setPan(panVal) {
      if (panner && getAudioMode() !== 'mono') {
        try {
          const clamped = Math.max(-0.75, Math.min(0.75, Number(panVal) || 0));
          panner.pan.cancelScheduledValues(ctx.currentTime);
          panner.pan.setValueAtTime(clamped, ctx.currentTime);
        } catch {}
      }
    },
    setCoords(x, y, customBounds) {
      if (panner) {
        try {
          const pan = panFromField(x, y, undefined, customBounds ?? bounds);
          panner.pan.cancelScheduledValues(ctx.currentTime);
          panner.pan.setValueAtTime(pan, ctx.currentTime);
        } catch {}
      }
    },
    stop() {
      if (!superPlayback.delete(handle)) return;
      if (crackles) clearTimeout(crackles);
      const now = ctx.currentTime;
      output.gain.cancelScheduledValues(now);
      output.gain.setValueAtTime(output.gain.value, now);
      output.gain.linearRampToValueAtTime(0, now + 0.15);
      hiss.stop(now + 0.16);
      for (const item of scheduledCrackles) {
        if (item.start > now + 0.16) { try { item.source.stop(item.start); } catch {} }
      }
    }
  };
  superPlayback.add(handle);
  return handle;
}

// Smoothly crossfaded filtered noise grain for continuous wind and puck-on-ice glides.

module.exports = { playVoice, playCollision, playBallHit, playPack, playUnwrap, playCoin, playSizzle };
