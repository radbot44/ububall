'use strict';

function packWav(audio) {
  const bytes = new Uint8Array(44 + audio.length * 4), view = new DataView(bytes.buffer);
  bytes.set(ubuEditions.wavHeader(audio.length));
  for (let c = 0; c < 2; c++) {
    const samples = audio.getChannelData(c);
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 4 + c * 2, Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768))), true);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

function createAudioEditor({ upload, notify, run, changed }) {
  const E = ubuEditions, A = ubuAudio, $ = id => document.getElementById(id);
  const rate = E.sampleRate, canvas = $('wave'), ctx = canvas.getContext('2d');
  let clip, buffer, player, generation = 0, loading = false;
  const value = key => $(key).valueAsNumber;
  function stop() {
    A.stop();
    player?.stop();
    player = null;
  }
  function sync() {
    for (const key of ['play-upload','edit-audio','remove-audio']) $(key).hidden = !clip;
    $('audio-edit').hidden = !buffer;
    $('audio-status').textContent = loading ? 'Opening audio…' : buffer ? 'Choose up to 30 seconds.' :
      clip ? 'Custom fanfare ready.' : 'Using the composed fanfare.';
  }
  function reset(saved) {
    stop();
    generation++;
    loading = false;
    buffer = null;
    clip = saved ? { ...saved } : null;
    $('clip-loop').checked = !!clip?.loop;
    sync();
  }
  function settings() {
    const start = Math.round(value('clip-start') * rate), end = Math.round(value('clip-end') * rate);
    const frames = end - start, fadeIn = value('fade-in') * rate, fadeOut = value('fade-out') * rate;
    if (!(start >= 0 && end <= buffer.length && frames > 0 && frames <= E.maxFrames))
      throw Error('Choose a valid interval of up to 30 seconds.');
    if (!(fadeIn >= 0 && fadeIn <= frames && fadeOut >= 0 && fadeOut <= frames))
      throw Error('Each fade must fit inside the selection.');
    return { start, frames, fadeIn, fadeOut, gain: value('clip-volume') / 100 };
  }
  function update() {
    $('volume-display').textContent = value('clip-volume') + '%';
    const w = canvas.width, h = canvas.height, raw = buffer.getChannelData(0);
    ctx.clearRect(0,0,w,h);
    ctx.fillStyle = '#ff995440';
    ctx.fillRect(w * value('clip-start') / buffer.duration, 0, w * (value('clip-end') - value('clip-start')) / buffer.duration, h);
    ctx.fillStyle = '#ffb37c';
    for (let x = 0; x < w; x++) {
      let peak = 0;
      for (let j = 0; j < 64; j++) peak = Math.max(peak, Math.abs(raw[Math.floor((x + j / 64) * raw.length / w)]));
      ctx.fillRect(x, h / 2 * (1 - peak), 1, Math.max(1, peak * h));
    }
    try { $('selection').textContent = (settings().frames / rate).toFixed(3) + ' seconds'; }
    catch (e) { $('selection').textContent = e.message; }
  }
  for (const input of $('audio-edit').querySelectorAll('input')) input.oninput = () => { stop(); update(); };
  async function open(decode) {
    stop();
    const token = ++generation;
    loading = true;
    buffer = null;
    sync();
    try {
      const decoded = await decode();
      if (token !== generation) return;
      if (!decoded || decoded.sampleRate !== rate) throw Error('Could not read the clip.');
      buffer = decoded;
      $('clip-start').value = 0;
      $('clip-end').value = Math.min(30, buffer.duration);
      $('fade-in').value = $('fade-out').value = 0;
      $('clip-volume').value = 100;
      update();
    } catch (error) {
      if (token === generation) notify('Audio unavailable. ' + error.message);
    } finally {
      if (token === generation) { loading = false; sync(); }
    }
  }
  function cut() {
    const { start, frames, fadeIn, fadeOut, gain } = settings();
    const output = new AudioBuffer({ length: frames, numberOfChannels: 2, sampleRate: rate });
    for (let c = 0; c < 2; c++) {
      const input = buffer.getChannelData(c % buffer.numberOfChannels), channel = output.getChannelData(c);
      for (let i = 0; i < frames; i++) {
        const a = fadeIn ? Math.min(1, i / fadeIn) : 1;
        const b = fadeOut ? Math.min(1, (frames - i - 1) / fadeOut) : 1;
        channel[i] = Math.max(-1, Math.min(1, input[start + i] * gain * a * b));
      }
    }
    return output;
  }
  $('pick-audio').onclick = () => $('audio-file').click();
  $('audio-file').onchange = event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) open(async () => new OfflineAudioContext(2, 1, rate).decodeAudioData(await file.arrayBuffer()));
  };
  $('edit-audio').onclick = () => open(() => A.prepareClip(clip));
  $('remove-audio').onclick = () => { reset(); changed(); };
  $('clip-loop').onchange = () => {
    stop();
    if (clip && !buffer) clip.loop = $('clip-loop').checked;
  };
  $('stop-audio').onclick = stop;
  $('play-upload').onclick = () => {
    stop();
    A.playFanfare({ clip: { ...clip, loop: $('clip-loop').checked } }, null, null, { loop: true });
  };
  $('cancel-audio').onclick = () => reset(clip);
  run($('hear-cut'), () => {
    stop();
    const ac = A.getAudioContext(true), gain = ac.createGain();
    player = ac.createBufferSource();
    player.buffer = cut();
    player.loop = $('clip-loop').checked;
    gain.gain.value = .65 * A.getMusicVolume();
    player.connect(gain);
    gain.connect(ac.destination);
    player.onended = () => gain.disconnect();
    player.start();
  });
  run($('upload-audio'), async () => {
    stop();
    const data = packWav(cut()), token = generation;
    $('audio-panel').inert = true;
    $('audio-status').textContent = 'Uploading clip…';
    try {
      const { hash } = await upload(data);
      if (generation === token) { reset({ hash, loop: $('clip-loop').checked }); changed(); }
    } finally { $('audio-panel').inert = false; sync(); }
  });
  reset();
  return { reset, stop, get() {
    if (buffer || loading) throw Error('Apply the audio cut or cancel it before saving.');
    return clip ? { ...clip } : undefined;
  } };
}
