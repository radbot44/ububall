'use strict';
// Short non-spatial UI sounds share the arena's master output and mono switch.
// A separate fader keeps interface sounds out of gameplay recordings.
const { setupAudioBuses, getAudioContext } = require('./buses.js');
let level = .5, output;
const keySamples = new Map();

// A plastic cap landing on a rubber stop. Render once per depth at the
// device sample rate, then reuse the buffer even for overlapping presses.
function softThock(ctx, deep) {
  if (keySamples.has(deep)) return keySamples.get(deep);
  const hz = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, Math.floor(hz * .19), hz);
  const samples = buffer.getChannelData(0);
  let seed = 0x886a + (deep ? 41 : 0);
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  // Each contact excites a short noise burst and a few damped resonances.
  // Times are in ms. Each resonance is [frequency, amplitude, decay time].
  function hit(offset, weight, rate, modes, air, decay, cutoff, bend = .035) {
    const start = Math.round(offset * .001 * hz);
    const lowPass = 1 - Math.exp(-2 * Math.PI * cutoff / hz);
    const highPass = 1 - Math.exp(-2 * Math.PI * 240 / hz);
    const phases = modes.map(() => noise() * 1.7);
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
      samples[j] += value * weight * Math.min(1, ms / .24) * Math.min(1, (samples.length - 1 - j) / 300);
    }
  }
  const rate = deep ? .77 : 1;
  hit(0, .23, rate, [[1598, .46, 3], [2307, .18, 2.2]], .65, 2.5, 4100);
  hit(deep ? 8 : 4, 1, deep ? .71 : 1, [
    [351, .65, 12.2], [492, .34, 9.1], [772, .34, 7], [1132, .14, 4.4], [1771, .07, 2]
  ], 1.18, 5.2, 1750, .18);
  hit(deep ? 10 : 5, .68, rate, [[171, .46, 18], [264, .21, 9], [572, .3, 6]], .5, 4, 750, .22);
  hit(deep ? 15 : 8, .29, rate, [[641, .32, 7], [1047, .18, 4]], .67, 4.6, 2400);
  let energy = 0;
  for (const s of samples) energy += s * s;
  const gain = (deep ? .0077 : .0057) * Math.sqrt(hz / energy);
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  keySamples.set(deep, buffer);
  return buffer;
}

function setInterfaceVolume(value) {
  level = Math.max(0, Math.min(1, Number(value) || 0));
  if (output) output.gain.setTargetAtTime(level, output.context.currentTime, .005);
}
function playInterface(cue = 'press') {
  if (!level) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  if (output?.context !== ctx) {
    keySamples.clear();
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
    case 'press':
    case 'deep': {
      const source = ctx.createBufferSource();
      source.buffer = softThock(ctx, cue === 'deep');
      source.connect(output);
      source.onended = () => source.disconnect();
      source.start(ctx.currentTime + .004);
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
