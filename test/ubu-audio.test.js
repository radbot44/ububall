'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ubu = require('../shared/ubu.js');
const audio = require('../shared/ubu-audio.js');

assert.equal(globalThis.ubuAudio, audio);

test('DNA voice & anthem parsing, pitch math, and panFromField spatial math', () => {
  assert.equal(audio.midiNote(0), 36);
  assert.equal(audio.midiNote(24), 60);
  assert.equal(audio.midiNote(63), 99);
  assert.ok(Math.abs(audio.noteFrequency(69) - 440) < 1e-6);
  assert.ok(Math.abs(audio.noteFrequency(57) - 220) < 1e-6);
  assert.equal(audio.noteName(60), 'C4');
  assert.equal(audio.noteName(69), 'A4');

  assert.equal(audio.parseVoiceInfo(null).instrument, 'Soft Bell');
  const parsed = audio.parseVoiceInfo({
    instrument: 3, pitch: 24, decay: 6, timbreMod: 1, scale: 2, tempo: 3, groove: 1,
    notes: [{ degree: 0, duration: 0 }, { degree: 2, duration: 1 }, { degree: 4, duration: 2 }, { degree: 0, duration: 3 }]
  });
  assert.equal(parsed.instrument, 'Crystal Chime');
  assert.equal(parsed.rootMidi, 60);
  assert.equal(parsed.tempoBpm, 120);
  assert.equal(parsed.notes[0].name, 'C4');
  assert.equal(parsed.notes[1].name, 'E4');
  assert.equal(parsed.notes[3].isRest, true);

  // 1/32 signature drop gate across bits 657-661
  let activeCount = 0;
  for (let g = 0; g < 32; g++) {
    const info = audio.parseVoiceInfo({
      pitch: 24, scale: 0, notes: [{ degree: 0, duration: 1 }],
      answerNotes: [{ degree: 2, duration: 1 }], phraseForm: g % 8, signatureGate: g
    });
    assert.equal(info.hasSignatureDrop, g === 31);
    if (info.hasSignatureDrop) {
      activeCount++;
      assert.equal(info.signatureDrop, audio.SIGNATURE_DROPS[(g % 8) & 3]);
    } else {
      assert.equal(info.signatureDrop, null);
    }
  }
  assert.equal(activeCount, 1);

  // All 8 phrase forms decode from 1024-bit DNA into in-key 16-note anthems
  const dna = new Uint8Array(128);
  const setBits = (buf, start, width, val) => {
    for (let i = 0; i < width; i++) {
      const bit = start + i, mask = 1 << (7 - (bit & 7));
      buf[bit >> 3] = (buf[bit >> 3] & ~mask) | (((val >> (width - i - 1)) & 1) ? mask : 0);
    }
  };
  setBits(dna, 534, 4, 3);
  setBits(dna, 538, 6, 24);
  setBits(dna, 550, 3, 0);
  for (let i = 0; i < 8; i++) {
    setBits(dna, 556 + i * 5, 5, ((i % 7) << 2) | (i % 3));
    setBits(dna, 601 + i * 5, 5, (((7 - i) % 7) << 2) | ((i + 1) % 3));
  }
  const majorPitches = audio.scalePitches(0);
  for (let form = 0; form < 8; form++) {
    setBits(dna, 598, 3, form);
    const info = audio.parseVoiceInfo(ubu.decode(dna).voice);
    assert.equal(info.hasAnthem, true);
    assert.equal(info.anthemNotes.length, 16);
    for (const n of info.anthemNotes) {
      if (!n.isRest) assert.ok(majorPitches.includes((((n.midi - info.rootMidi) % 12) + 12) % 12));
    }
    if (form === 1 || form === 6 || form === 7) {
      const last = info.effectiveAnswerNotes.findLast(n => !n.isRest);
      assert.equal((((last.midi - info.rootMidi) % 12) + 12) % 12, 0);
    }
    if (form === 5) assert.equal(info.effectiveAnswerNotes[0].midi, info.answerNotes[0].midi + 12);
  }

  // Spatial panFromField math (landscape, portrait, mono)
  audio.setAudioMode('mono');
  assert.equal(audio.panFromField(1000, 300), 0);
  audio.setAudioMode('stereo');
  audio.setOrientation(false);
  assert.equal(Number(audio.panFromField(500, 300).toFixed(4)), 0);
  assert.equal(Number(audio.panFromField(0, 300).toFixed(4)), -0.75);
  assert.equal(Number(audio.panFromField(1000, 300).toFixed(4)), 0.75);
  assert.equal(Number(audio.panFromField(-200, 300).toFixed(4)), -0.75);
  assert.equal(Number(audio.panFromField(1200, 300).toFixed(4)), 0.75);
  audio.setOrientation(true);
  assert.equal(Number(audio.panFromField(500, 300).toFixed(4)), 0);
  assert.equal(Number(audio.panFromField(500, 0).toFixed(4)), -0.75);
  assert.equal(Number(audio.panFromField(500, 600).toFixed(4)), 0.75);
  audio.setOrientation(false);

  // Custom rink sizes pan by percentage of field bounds
  const narrow = { left: 60, right: 500, top: 60, bottom: 300 };
  audio.setFieldBounds(narrow);
  assert.equal(Number(audio.panFromField(280, 180).toFixed(4)), 0);
  assert.equal(Number(audio.panFromField(60, 180).toFixed(4)), -0.75);
  assert.equal(Number(audio.panFromField(500, 180).toFixed(4)), 0.75);
  audio.setOrientation(true);
  assert.equal(Number(audio.panFromField(280, 180).toFixed(4)), 0);
  assert.equal(Number(audio.panFromField(280, 60).toFixed(4)), -0.75);
  assert.equal(Number(audio.panFromField(280, 300).toFixed(4)), 0.75);
  audio.setOrientation(false);

  const wide = { left: 60, right: 1820, top: 60, bottom: 540 };
  audio.setFieldBounds(wide);
  assert.equal(Number(audio.panFromField(940, 300).toFixed(4)), 0);
  assert.equal(Number(audio.panFromField(500, 300).toFixed(4)), -0.375);
  assert.equal(Number(audio.panFromField(1820, 300).toFixed(4)), 0.75);

  const tall = { left: 60, right: 940, top: 60, bottom: 1020 };
  audio.setFieldBounds(tall);
  audio.setOrientation(true);
  assert.equal(Number(audio.panFromField(500, 540).toFixed(4)), 0);
  assert.equal(Number(audio.panFromField(500, 300).toFixed(4)), -0.375);
  assert.equal(Number(audio.panFromField(500, 1020).toFixed(4)), 0.75);
  audio.setOrientation(false);

  assert.equal(Number(audio.panFromField(60, 300, false, wide).toFixed(4)), -0.75);
  audio.setFieldBounds(null);
  assert.equal(Number(audio.panFromField(500, 300).toFixed(4)), 0);
});

test('chordFor and loopVariations stay in key and deterministic from DNA', () => {
  const major = audio.scalePitches(0);
  assert.deepEqual(major, [0, 2, 4, 5, 7, 9, 11]);
  assert.deepEqual(audio.chordFor(major, 0).tones, [0, 4, 7]);
  assert.deepEqual(audio.chordFor(major, 5).tones, [5, 9, 0]);
  for (let hp = 0; hp < 8; hp++) {
    for (let scale = 0; scale < 8; scale++) {
      const pitches = audio.scalePitches(scale);
      for (const pc of pitches) {
        const ch = audio.chordFor(pitches, pc, hp, 2);
        assert.ok(ch.tones.includes(pc));
        assert.equal(ch.pedal, hp === 3);
      }
    }
  }
  const voice = {
    instrument: 5, pitch: 28, decay: 4, timbreMod: 1, scale: 1, tempo: 4, groove: 0,
    notes: Array.from({ length: 8 }, (_, i) => ({ degree: (i * 5) % 8, duration: i % 4 }))
  };
  const cycle = audio.loopVariations(voice);
  assert.equal(cycle.length, 4);
  assert.equal(cycle[0], null);
  assert.equal(cycle[2], null);
  assert.ok(cycle[1] && cycle[3] && cycle[1] !== cycle[3]);
  assert.deepEqual(audio.loopVariations({ ...voice }), cycle);
  const pitches = audio.scalePitches(voice.scale), info = audio.parseVoiceInfo(voice);
  const notes = info.notes.map(n => ({ ...n, semi: n.isRest ? null : n.midi - info.rootMidi }));
  for (const variation of [cycle[1], cycle[3]]) {
    const varied = variation(notes, pitches);
    assert.deepEqual(varied.map(n => n.beats).sort(), notes.map(n => n.beats).sort());
    for (const n of varied) if (!n.isRest) assert.ok(pitches.includes(((n.semi % 12) + 12) % 12));
  }
});
