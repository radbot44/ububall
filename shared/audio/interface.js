'use strict';
// Short non-spatial UI sounds share the arena's master output and mono switch.
// A separate fader keeps interface sounds out of gameplay recordings.
const { setupAudioBuses, getAudioContext } = require('./buses.js');
let level = .5, output;
function setInterfaceVolume(value) {
  level = Math.max(0, Math.min(1, Number(value) || 0));
  if (output) output.gain.setTargetAtTime(level, output.context.currentTime, .005);
}
function playInterface(cue) {
  if (!level) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  if (output?.context !== ctx) {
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
    case 'transition': {
      const noise = ctx.createBuffer(1, Math.floor(.17 * ctx.sampleRate), ctx.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() - .5) * Math.sin(Math.PI * i / samples.length) * .14;
      const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter();
      src.buffer = noise;
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(750, now);
      filter.frequency.exponentialRampToValueAtTime(3100, now + .17);
      src.connect(filter); filter.connect(output);
      src.onended = () => { src.disconnect(); filter.disconnect(); };
      src.start(now);
      ping(290, 105, .16, .105);
      break;
    }
    case 'tab': ping(610, 830, .09); break;
    case 'select': ping(325, 740, .14); break;
    case 'replay': ping(750, 500, .07, 0, .04); break;
    case 'join': melody([392, 523], .065); break;
    case 'ready': melody([659, 880], .065); break;
    case 'challenge': melody([523, 440, 659], .11); break;
    case 'matched': melody([392, 587, 784], .09); break;
    case 'advance': melody([523, 784], .13); break;
    case 'upset': melody([494, 740, 988], .085); break;
    case 'out': melody([440, 370, 294], .14); break;
    case 'win': melody([392, 494, 587, 784], .078); break;
    default: ping(535, 195, .1, 0, .09, 'triangle'); ping(660, 815, .065, .05, .025);
  }
}
module.exports = { setInterfaceVolume, playInterface };
