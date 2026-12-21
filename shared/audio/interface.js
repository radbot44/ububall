'use strict';
// Short non-spatial UI sounds share the arena's master output and mono switch.
// A separate fader keeps interface sounds out of gameplay recordings.
const { setupAudioBuses, getAudioContext } = require('./buses.js');
let level = .5, output;
const samplesByCue = new Map();

function noiseSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
}

function levelSample(samples, hz, target, mix = 1) {
  let energy = 0;
  for (const s of samples) energy += s * s;
  const gain = target * Math.sqrt(hz / energy);
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i] * gain;
    samples[i] = mix === 1 ? value : mix * Math.tanh(value);
  }
}

// Low knock. A short catch followed by the weight of the dial. The end
// stop has its own resonance, independent of the softer running clicks.
function lowKnock(samples, hz, stop) {
  const noise = noiseSource(1177);
  const lowPass = 1 - Math.exp(-2 * Math.PI * 1100 / hz);
  function tap(offset, rate, modes, air, decay) {
    const start = Math.round(offset * .001 * hz);
    let low = 0;
    for (let i = start; i < samples.length; i++) {
      const t = (i - start) / hz, ms = t * 1000;
      const phase = 2 * Math.PI * rate * (t + .00054 * (1 - Math.exp(-ms / 2.8)));
      low += lowPass * (noise() - low);
      let value = low * air * Math.exp(-ms / decay);
      for (const [frequency, gain, duration] of modes) {
        value += Math.sin(frequency * phase) * gain * Math.exp(-ms / duration);
      }
      samples[i] += value * Math.min(1, ms / .65) * Math.min(1, (samples.length - 1 - i) / 220);
    }
  }
  const rate = stop ? .88 : 1;
  tap(0, rate, [[427,.21,5], [662,.2,3.8], [878,.11,2]], .88, 2.8);
  tap(3.1, rate, [[178,.59,12], [274,.38,8.1], [375,.17,6.4]], .75, 3.7);
  if (stop) tap(5.1, 1, [[167,.42,14.5], [252,.31,10.3], [361,.19,7.4], [523,.11,5.6]], .68, 4);
  const smooth = 1 - Math.exp(-2 * Math.PI * 980 / hz), cut = 1 - Math.exp(-2 * Math.PI * 78 / hz);
  let a = 0, b = 0, dc = 0;
  for (let i = 0; i < samples.length; i++) {
    a += smooth * (samples[i] - a);
    b += smooth * (a - b);
    dc += cut * (b - dc);
    samples[i] = b - dc;
  }
  levelSample(samples, hz, .15 * (stop ? .017 : .0093 * 10 ** (-5 / 20)));
}

function cabinetSample(ctx, cue) {
  const hz = ctx.sampleRate;
  const dial = cue === 'knob' || cue === 'stop';
  const key = cue === 'press' || cue === 'deep', deep = cue === 'deep';
  const buffer = ctx.createBuffer(1, Math.floor(hz * (dial ? .105 : key ? .19 : .18)), hz);
  const samples = buffer.getChannelData(0);
  if (dial) {
    lowKnock(samples, hz, cue === 'stop');
    return buffer;
  }
  const noise = noiseSource(key ? 0x886a + (deep ? 41 : 0) : 27792 + cue.length * 179);
  // Each contact excites a short noise burst and a few damped resonances.
  // Times are in ms. Each resonance is [frequency, amplitude, decay time].
  function hit(offset, weight, rate, modes, air, decay, cutoff, bend = key ? .035 : .04) {
    const start = Math.round(offset * .001 * hz);
    const lowPass = 1 - Math.exp(-2 * Math.PI * cutoff / hz);
    const highPass = 1 - Math.exp(-2 * Math.PI * (key ? 240 : 390) / hz);
    const phases = modes.map(() => noise() * (key ? 1.7 : 1.6));
    let low = 0, dc = 0;
    for (let j = start; j < samples.length; j++) {
      const t = (j - start) / hz, ms = 1000 * t;
      low += lowPass * (noise() - low);
      dc += highPass * (low - dc);
      let value = air * (low - dc) * Math.exp(-ms / decay);
      const phase = 2 * Math.PI * rate * (t + .003 * bend * (1 - Math.exp(-ms / 3)));
      for (let i = 0; i < modes.length; i++) {
        const [frequency, gain, duration] = modes[i];
        value += gain * Math.exp(-ms / duration) * Math.sin(phase * frequency + phases[i]);
      }
      samples[j] += value * weight * Math.min(1, ms / (key ? .24 : .2)) * Math.min(1, (samples.length - 1 - j) / 300);
    }
  }
  const rubber = [
    [351, .65, 12.2], [492, .34, 9.1], [772, .34, 7], [1132, .14, 4.4], [1771, .07, 2]
  ];
  if (key) {
    const rate = deep ? .77 : 1;
    hit(0, .23, rate, [[1598, .46, 3], [2307, .18, 2.2]], .65, 2.5, 4100);
    hit(deep ? 8 : 4, 1, deep ? .71 : 1, rubber, 1.18, 5.2, 1750, .18);
    hit(deep ? 10 : 5, .68, rate, [[171, .46, 18], [264, .21, 9], [572, .3, 6]], .5, 4, 750, .22);
    hit(deep ? 15 : 8, .29, rate, [[641, .32, 7], [1047, .18, 4]], .67, 4.6, 2400);
    levelSample(samples, hz, deep ? .0077 : .0057);
    return buffer;
  }
  const latch = [[618,.46,6], [877,.42,4.7], [1351,.34,4.3], [2155,.25,2.6], [3220,.1,1.3]];
  if (cue === 'on' || cue === 'off') {
    const on = cue === 'on', tooth = [[1220,.52,3.7], [1950,.26,2.6], [2740,.12,1.5], [633,.29,4.6]];
    hit(0, .46, on ? .89 : 1.13, tooth, 1.45, 2.8, 3400);
    hit(3, .14, 1, [], .83, 10, 4400);
    hit(24, 1, on ? 1.07 : .83, latch, 1.36, 3.4, 3500, .1);
    hit(26, .7, on ? 1.15 : .93, rubber, .78, 3.6, 1620, .1);
    hit(32, .21, on ? 1.14 : .9, tooth, 1.1, 2.4, 2860);
    levelSample(samples, hz, on ? .031 : .03, .17);
  } else {
    const seat = [[225,.42,18], [374,.4,12], [485,.22,13], [730,.27,8], [1190,.14,5]];
    const magnet = [[871,.34,6.6], [1390,.28,6.1], [1947,.21,4.6], [2762,.13,3.9]];
    if (cue === 'lift') {
      hit(0, .78, 1.32, seat, .66, 4.3, 1470, -.19);
      hit(6, .72, 1.03, magnet, 1, 3.1, 3150, -.13);
      hit(12, .25, 1.3, latch, .63, 3.5, 2850, -.16);
    } else {
      hit(0, .47, .88, magnet, .9, 2.6, 3720);
      hit(9, .82, .91, rubber, 1.2, 5.1, 2060, .2);
      hit(11, .92, .83, seat, .7, 4, 1310, .14);
      hit(15, .53, .87, magnet, 1.2, 3.1, 3750, .09);
      hit(30, .19, 1.1, latch, .68, 3, 2400);
    }
    levelSample(samples, hz, cue === 'lift' ? .025 : .045, .18);
  }
  return buffer;
}

function setInterfaceVolume(value) {
  level = Math.max(0, Math.min(1, Number(value) || 0));
  if (output) output.gain.setTargetAtTime(level, output.context.currentTime, .005);
}
function playInterface(cue = 'press', delay = 0) {
  if (!level) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  if (output?.context !== ctx) {
    samplesByCue.clear();
    output = ctx.createGain();
    output.gain.value = level;
    output.connect(setupAudioBuses(ctx).masterGain);
  }
  const now = ctx.currentTime + .004;
  function ping(from, to, length, delay = 0, amount = .085, type = 'sine') {
    const start = now + delay, end = start + length;
    const source = ctx.createOscillator(), gain = ctx.createGain();
    source.type = type;
    source.frequency.setValueAtTime(from, start);
    source.frequency.exponentialRampToValueAtTime(to, end);
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(amount, start + .006);
    gain.gain.exponentialRampToValueAtTime(.0001, end);
    source.connect(gain); gain.connect(output);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start(start); source.stop(end + .01);
  }
  const melody = (notes, step) => notes.forEach((f, i) => ping(f, f, .33, i * step, .1, 'triangle'));
  switch (cue) {
    case 'knob':
    case 'stop':
    case 'on':
    case 'off':
    case 'lift':
    case 'seat':
    case 'press':
    case 'deep': {
      const source = ctx.createBufferSource();
      if (!samplesByCue.has(cue)) samplesByCue.set(cue, cabinetSample(ctx, cue));
      source.buffer = samplesByCue.get(cue);
      if (cue === 'knob') source.playbackRate.value = 2 ** (-4 / 12);
      source.connect(output);
      source.onended = () => source.disconnect();
      source.start(ctx.currentTime + .004 + delay);
      break;
    }
    case 'join': melody([392, 523], .065); break;
    case 'ready': melody([659, 880], .065); break;
    case 'challenge': melody([523, 440, 659], .11); break;
    case 'matched': melody([392, 587, 784], .09); break;
    case 'advance': melody([523, 784], .13); break;
    case 'upset': melody([494, 740, 988], .085); break;
    case 'out': melody([440, 370, 294], .14); break;
    case 'win': melody([392, 494, 587, 784], .078); break;
  }
}
module.exports = { setInterfaceVolume, playInterface };
