/* Ubu voice preview, collision chimes, pack opening foley, and coin/sizzle effects. */
'use strict';
const { decaySeconds, parseVoiceInfo } = require('./theory.js');
const { panFromField, getPan, routePanner, getAudioContext, sharedChains, createMasterChain, superPlayback, getActivePlayback, setActivePlayback, isOfflineContext, stopAll, getAudioMode } = require('./buses.js');
const { playTone, strike, grainNoise, noiseGrain, blip } = require('./synth.js');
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

// High-voltage seam discharge ("BZzZZzzZZTtT"): bipolar sub-100us N-wave sparks and noise-excited
// 3.5-9 kHz air-channel crackles alternate between tight breakdown surges ("ZZ") and starved
// static sputter bridges ("zz"), then snap off into dry trailing static ticks ("TtT") with <1.8 kHz cut.
function biquadArc(samples, rate, type, f0, Q = 0.707, gainDb = 0) {
  const nyq = rate * 0.44;
  if (f0 >= nyq && type === 'highpass') { samples.fill(0); return samples; }
  const fc = Math.max(20, Math.min(f0, nyq));
  const w0 = 2 * Math.PI * fc / rate, cos = Math.cos(w0), sin = Math.sin(w0), alpha = sin / (2 * Q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'highpass') {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else {
    const A = 10 ** (gainDb / 40);
    b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
  }
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    samples[i] = y0;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
  }
  return samples;
}

function chargeArcBuffer(ctx, stage = 3, compact = false) {
  const rate = ctx.sampleRate;
  const p = (Math.max(1, Math.min(5, stage)) - 1) / 4;
  const bouts = compact
    ? [
        { mode: 'ZZ', dur: 0.044 + 0.016 * p, hz: 182 + Math.random() * 32, amp: 0.94 },
        { mode: 'zz', dur: 0.022 + 0.008 * p, hz: 102 + Math.random() * 30, amp: 0.40 },
        { mode: 'ZZ', dur: 0.050 + 0.024 * p, hz: 208 + Math.random() * 36, amp: 1.00 }
      ]
    : [
        { mode: 'ZZ', dur: 0.046 + 0.014 * p, hz: 174 + Math.random() * 26, amp: 0.92 },
        { mode: 'zz', dur: 0.025 + 0.008 * p, hz: 96 + Math.random() * 30, amp: 0.36 },
        { mode: 'ZZ', dur: 0.068 + 0.024 * p, hz: 206 + Math.random() * 34, amp: 1.00 },
        { mode: 'zz', dur: 0.028 + 0.010 * p, hz: 90 + Math.random() * 32, amp: 0.34 },
        { mode: 'ZZ', dur: 0.062 + 0.032 * p, hz: 188 + Math.random() * 34, amp: 0.96 },
        ...(stage >= 4 ? [
          { mode: 'zz', dur: 0.019, hz: 104 + Math.random() * 28, amp: 0.36 },
          { mode: 'ZZ', dur: 0.046 + 0.018 * p, hz: 222 + Math.random() * 32, amp: 0.98 }
        ] : [])
      ];

  let arcDur = 0.003;
  for (const b of bouts) arcDur += b.dur;
  const tailBudget = compact ? 0.095 : (0.128 + 0.024 * p);
  const len = Math.ceil((arcDur + tailBudget) * rate);
  const buffer = ctx.createBuffer(1, len, rate);
  const buf = buffer.getChannelData(0);

  function spark(at, amp, crisp = 0.7, pol = Math.random() < 0.5 ? 1 : -1) {
    const i0 = Math.round(at * rate);
    if (i0 < 0 || i0 >= len) return;
    const nHalf = Math.max(1, Math.round((0.000052 + 0.000044 * crisp) * rate));
    const decaySec = 0.00022 + 0.00046 * crisp;
    const end = Math.min(len, i0 + nHalf * 2 + Math.ceil(decaySec * 4.5 * rate));
    const fRes = Math.min(rate * 0.40, 3500 + Math.random() * 5600);
    const rPole = Math.exp(-Math.PI * (950 + 1050 * (1 - crisp)) / rate);
    const twoRcos = 2 * rPole * Math.cos(2 * Math.PI * fRes / rate), r2 = rPole * rPole;
    let y1 = 0, y2 = 0, prevW = 0;
    for (let i = i0; i < end; i++) {
      const k = i - i0;
      const shock = k < nHalf ? pol : (k < nHalf * 2 ? -pol * 0.94 : 0);
      const env = Math.exp(-(k / rate) / decaySec);
      const w = Math.random() * 2 - 1, diff = w - prevW;
      prevW = w;
      const y0 = diff * 0.30 + twoRcos * y1 - r2 * y2;
      y2 = y1; y1 = y0;
      buf[i] += amp * (shock * 0.88 + env * (diff * 0.38 + y0 * 0.50));
    }
  }

  spark(0.001, 1.0, 1.0, 1);
  spark(0.0025, 0.75, 0.85, -1);

  let cursorT = 0.003, prevHiss = 0;
  for (let bIdx = 0; bIdx < bouts.length; bIdx++) {
    const bout = bouts[bIdx], startT = cursorT, endT = cursorT + bout.dur;
    cursorT = endT;
    if (bout.mode === 'ZZ') {
      const gap = bIdx > 0 ? (0.003 + Math.random() * 0.004) : 0;
      let t = startT + gap, cycle = 0;
      spark(t, bout.amp * 0.95, 0.95);
      while (t < endT) {
        const period = (1 / bout.hz) * (0.83 + 0.34 * Math.random());
        if (Math.random() < 0.89) {
          const a = bout.amp * (0.64 + 0.36 * Math.random());
          spark(t, a, 0.50 + 0.44 * Math.random(), (cycle & 1) ? -1 : 1);
          if (Math.random() < 0.68) {
            spark(t + period * (0.38 + 0.18 * Math.random()), a * (0.40 + 0.24 * Math.random()), 0.32 + 0.32 * Math.random(), (cycle & 1) ? 1 : -1);
          }
          if (Math.random() < 0.24) spark(t + 0.0008 + Math.random() * 0.0012, a * 0.38, 0.30);
        }
        t += period;
        cycle++;
      }
      const i0 = Math.round((startT + gap) * rate), i1 = Math.min(len, Math.round(endT * rate));
      for (let i = i0; i < i1; i++) {
        const w = Math.random() * 2 - 1, hp = w - prevHiss;
        prevHiss = w;
        buf[i] += bout.amp * hp * 0.05;
      }
    } else {
      let t = startT + 0.002;
      while (t < endT) {
        if (Math.random() < 0.75) spark(t, bout.amp * (0.45 + 0.90 * (Math.random() ** 1.45)), 0.34 + 0.54 * Math.random());
        t += (1 / bout.hz) * (0.42 + 1.20 * Math.random());
      }
    }
  }

  spark(arcDur, 0.84, 0.88);
  const ticks = compact
    ? [[0.015, 0.78], [0.027, 0.38], [0.056, 0.66]]
    : [
        [0.016, 0.88],
        [0.027, 0.44],
        ...(stage >= 3 ? [[0.049, 0.35]] : []),
        [0.073, 0.80],
        ...(stage >= 5 ? [[0.084, 0.38], [0.110, 0.60]] : [])
      ];
  for (const [dt, baseAmp] of ticks) {
    const t = arcDur + Math.max(0.010, dt + (Math.random() - 0.5) * 0.006);
    spark(t, baseAmp * (0.85 + 0.25 * Math.random()), baseAmp > 0.6 ? 0.92 : 0.45);
  }

  if (rate >= 16000) {
    biquadArc(buf, rate, 'highpass', 1800, 0.90);
    biquadArc(buf, rate, 'highpass', 1450, 0.707);
    biquadArc(buf, rate, 'peaking', 3950, 1.35, 4.5);
    biquadArc(buf, rate, 'peaking', 9000, 1.15, 4.5);
  } else {
    biquadArc(buf, rate, 'highpass', Math.min(1400, rate * 0.28), 0.707);
  }
  for (let i = 0; i < len; i++) {
    const x = buf[i] * 1.44;
    buf[i] = Math.max(-0.94, Math.min(0.94, x / (1 + 0.28 * Math.abs(x))));
  }
  return buffer;
}

function packBuzz(ctx, dest, start, stage, options = {}) {
  const { pan = 0, compact = false, level = (compact ? 0.32 : 0.42) + 0.065 * stage } = options;
  const source = ctx.createBufferSource(), gain = ctx.createGain(), cleanup = [];
  source.buffer = chargeArcBuffer(ctx, stage, compact);
  gain.gain.setValueAtTime(level, start);
  source.connect(gain);
  gain.connect(routePanner(ctx, dest, { pan }, cleanup));
  source.onended = () => {
    source.disconnect();
    gain.disconnect();
    for (const node of cleanup) node.disconnect();
  };
  source.start(start);
}

function playPack(kind, options = {}) {
  const ctx = options.ctx || getAudioContext();
  if (!ctx) return;
  const hasCharge = Boolean(options.charged || (options.charge ?? options.stage) > 0 || options.charges?.some(c => c > 0));
  const hold = kind === 'scamper' || kind === 'charge' || hasCharge || options.material ? 0.74 : 0.44;
  const master = createMasterChain(ctx, null, hold);
  if (!sharedChains.has(ctx) && (hasCharge || kind === 'charge' || options.material)) {
    master.frequency.setValueAtTime(16000, ctx.currentTime);
  }
  const now = ctx.currentTime;
  const clampStage = v => Math.max(0, Math.min(5, Math.trunc(v) || 0));
  if (kind === 'deal') {
    const slotCharges = Array.isArray(options.charges) ? options.charges.map(clampStage) : null;
    const fallbackCharge = clampStage(options.charge);
    for (let i = 0; i < 3; i++) {
      const pan = (i - 1) * 0.5, landAt = now + i * 0.12;
      noiseGrain(ctx, master, landAt, 0.09, { freq: 2600, to: 900, level: 0.5, pan });
      const st = slotCharges ? slotCharges[i] : (i === 1 ? fallbackCharge : 0);
      if (st > 0) packBuzz(ctx, master, landAt + 0.045, st, { pan, compact: true, level: 0.30 + 0.055 * st });
    }
  } else if (kind === 'pick') {
    blip(ctx, master, now, 0.14, 420, 940, 0.45);
    noiseGrain(ctx, master, now, 0.05, { freq: 3200, to: 1800, level: 0.25 });
    const st = clampStage(options.charge ?? options.stage);
    if (st > 0) packBuzz(ctx, master, now + 0.055, st, { compact: true, level: 0.34 + 0.06 * st });
  } else if (kind === 'charge') {
    const st = Math.max(1, clampStage(options.stage ?? options.charge ?? 3));
    packBuzz(ctx, master, now, st, { level: 0.42 + 0.07 * st });
  } else if (kind === 'crack') {
    // An eggshell tap: a light tick, with more small crackles as the crack spreads.
    const stage = options.stage || 1;
    noiseGrain(ctx, master, now, 0.004, { freq: 3600, q: 2, level: 0.3 });
    blip(ctx, master, now, 0.02, 1700, 1400, 0.08);
    for (let i = 1; i < stage * 2; i++) noiseGrain(ctx, master, now + 0.01 + Math.random() * 0.05 * stage, 0.003, { freq: 2600 + Math.random() * 3000, q: 2, level: 0.12 + 0.04 * stage });
    const st = clampStage(options.charge);
    if (st > 0) packBuzz(ctx, master, now + 0.018, st, { compact: true, level: 0.24 + 0.05 * st });
  } else if (kind === 'reveal') {
    blip(ctx, master, now, 0.11, 520, 1040, 0.28);
    blip(ctx, master, now + 0.055, 0.16, 780, 1320, 0.2);
    noiseGrain(ctx, master, now, 0.04, { freq: 4200, to: 2400, level: 0.12 });
    if (options.charged) packBuzz(ctx, master, now + 0.075, 2, { compact: true, level: 0.36 });
    if (options.material) {
      const baseOffset = options.charged ? 0.13 : 0.075;
      [[1568, 2093, -0.25], [1976, 2637, 0.2], [2349, 3136, 0]].forEach(([f0, f1, pan], idx) => {
        const t = now + baseOffset + idx * 0.05;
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
  const at = fraction => now + fraction * seconds;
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
    for (let i = 0; i < 9; i++) noiseGrain(ctx, master, at(0.06 + i * 0.03), 0.003, { freq: 3200, q: 3, level: 0.14 });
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
    noiseGrain(ctx, master, at(0.05), 0.24 * seconds, { freq: 1400, to: 2600, q: 0.9, level: 0.05 });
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
  const charge = Math.max(0, Math.min(5, Math.trunc(options.charge) || 0));
  if (charge > 0) {
    const burstAt = at(type === 'cookie' ? 0.28 : type === 'plastic' ? 0.52 : 0.22);
    packBuzz(ctx, master, burstAt, charge, { level: 0.42 + 0.07 * charge });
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
