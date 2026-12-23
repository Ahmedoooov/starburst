/**
 * SinuousAudio — Adaptive Web Audio API soundtrack & SFX engine.
 * - 3 selectable 8-bar soundtracks (Hypnotic Bells, Liquid Space, Whimsical Pulse)
 * - 3 seamless musical stems (Menu -> Gameplay -> Shield Boost)
 * - Heavy Glass Burst impact SFX with pentatonic combo pitch progression
 */
window.SinuousAudio = (() => {
  let ctx = null;
  let masterGain = null;
  let compressor = null;
  let reverbNode = null;
  let reverbSend = null;
  let noiseBuffer = null;

  let menuBus = null;
  let calmBus = null;
  let shieldBus = null;
  let calmFilter = null;

  let isRunning = false;
  let isMuted = false;
  let volume = 0.75;
  let currentTrack = 'bells';
  let currentState = 'stopped'; // 'stopped' | 'menu' | 'calm' | 'shield'

  let schedulerId = null;
  let nextNoteTime = 0;
  let stepIndex = 0;
  let comboIndex = 0;
  let lastSmashTime = 0;
  let onStateChange = null;

  function safeReadPref(key, fallback) {
    try {
      const val = window.localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function safeWritePref(key, val) {
    try {
      window.localStorage.setItem(key, String(val));
    } catch (_) {}
  }

  // Restore saved user audio preferences
  currentTrack = safeReadPref('sinuous.track', 'bells');
  volume = Math.max(0, Math.min(1, Number(safeReadPref('sinuous.volume', '0.75')) || 0.75));
  isMuted = safeReadPref('sinuous.muted', '0') === '1';

  function midiToHz(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  function init() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();

      compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 4.5;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;

      masterGain = ctx.createGain();
      masterGain.gain.value = isMuted ? 0 : volume;

      // Stereo cosmic hall reverb impulse
      const rate = ctx.sampleRate;
      const len = Math.floor(rate * 1.8);
      const ir = ctx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const env = Math.pow(1 - i / len, 2.6);
          d[i] = (Math.random() * 2 - 1) * env * 0.42;
        }
      }
      reverbNode = ctx.createConvolver();
      reverbNode.buffer = ir;

      reverbSend = ctx.createGain();
      reverbSend.gain.value = 0.34;

      // Shared white-noise buffer
      const nLen = Math.floor(rate * 1.0);
      noiseBuffer = ctx.createBuffer(1, nLen, rate);
      const nd = noiseBuffer.getChannelData(0);
      for (let i = 0; i < nLen; i++) nd[i] = Math.random() * 2 - 1;

      // Parallel synchronized music stems
      menuBus = ctx.createGain();
      menuBus.gain.value = 0.0001;

      calmBus = ctx.createGain();
      calmBus.gain.value = 0.0001;

      calmFilter = ctx.createBiquadFilter();
      calmFilter.type = 'lowpass';
      calmFilter.frequency.value = 1900;
      calmFilter.Q.value = 0.9;

      shieldBus = ctx.createGain();
      shieldBus.gain.value = 0.0001;

      menuBus.connect(compressor);
      menuBus.connect(reverbSend);

      calmBus.connect(calmFilter);
      calmFilter.connect(compressor);
      calmFilter.connect(reverbSend);

      shieldBus.connect(compressor);
      shieldBus.connect(reverbSend);

      reverbSend.connect(reverbNode);
      reverbNode.connect(compressor);

      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return true;
  }

  // 8-bar (128-step) adaptive soundtracks
  const TRACKS = {
    bells: {
      bpm: 122,
      chords: [
        [53, 57, 60, 64], [55, 59, 62, 64], [52, 55, 59, 62], [57, 60, 64, 67],
        [53, 57, 60, 64], [55, 59, 62, 67], [48, 55, 60, 64], [55, 60, 62, 67]
      ],
      bassLine: [
        [41,0,0,41, 0,0,48,0, 41,0,48,0, 45,0,43,0],
        [43,0,0,43, 0,0,50,0, 43,0,50,0, 47,0,45,0],
        [40,0,0,40, 0,0,47,0, 40,0,47,0, 43,0,45,0],
        [45,0,0,45, 0,0,52,0, 45,0,52,0, 48,0,47,0],
        [41,0,0,41, 0,0,48,0, 41,0,48,0, 50,0,48,0],
        [43,0,0,43, 0,0,50,0, 43,0,50,0, 52,0,50,0],
        [36,0,0,36, 0,0,48,0, 43,0,48,0, 52,0,48,0],
        [43,0,0,43, 0,0,50,0, 43,0,47,0, 50,0,45,0]
      ],
      menuBell: [
        [72,0,0,76, 0,0,79,0, 0,0,76,0, 74,0,0,0],
        [74,0,0,79, 0,0,81,0, 0,0,79,0, 76,0,0,0]
      ],
      calmMotif: [
        [72,0,0,76, 0,0,79,0, 81,0,79,0, 76,0,72,0],
        [74,0,0,79, 0,0,83,0, 81,0,79,0, 74,0,0,0],
        [71,0,0,76, 0,0,79,0, 76,0,74,0, 71,0,72,0],
        [72,0,76,0, 81,0,79,0, 76,0,0,72, 74,0,76,0],
        [72,0,0,76, 0,0,79,0, 84,0,81,0, 79,0,76,0],
        [74,0,0,79, 0,0,83,0, 86,0,83,0, 79,0,0,0],
        [76,0,79,0, 84,0,83,0, 79,0,76,0, 72,0,76,0],
        [74,0,79,0, 81,0,79,0, 76,0,74,0, 72,0,0,0]
      ],
      shieldLead: [
        [84,0,84,88, 0,86,84,0, 81,0,84,88, 0,0,91,0],
        [86,0,86,91, 0,88,86,0, 83,0,86,88, 0,0,83,0],
        [83,0,83,88, 0,86,83,0, 79,0,83,86, 0,84,83,0],
        [84,0,88,0, 91,0,88,86, 84,0,81,0, 84,86,88,0],
        [84,0,84,88, 0,86,84,0, 88,0,91,93, 0,91,88,0],
        [86,0,86,91, 0,88,86,0, 91,0,93,95, 0,91,86,0],
        [96,0,91,0, 88,0,91,93, 91,0,88,0, 84,0,88,0],
        [86,0,88,91, 0,88,86,83, 86,0,83,0, 79,0,83,0]
      ]
    },
    liquid: {
      bpm: 130,
      chords: [
        [50, 54, 57, 61], [47, 50, 54, 57], [55, 59, 62, 66], [57, 61, 64, 66],
        [50, 54, 57, 61], [54, 57, 61, 64], [55, 59, 62, 66], [57, 62, 64, 69]
      ],
      bassLine: [
        [38,0,0,38, 0,0,45,0, 38,0,50,0, 45,0,42,0],
        [35,0,0,35, 0,0,42,0, 35,0,47,0, 42,0,38,0],
        [43,0,0,43, 0,0,50,0, 43,0,55,0, 50,0,47,0],
        [45,0,0,45, 0,0,52,0, 45,0,57,0, 52,0,49,0],
        [38,0,0,38, 0,0,45,0, 38,0,50,0, 45,0,40,0],
        [42,0,0,42, 0,0,49,0, 42,0,54,0, 49,0,45,0],
        [43,0,0,43, 0,0,50,0, 43,0,55,0, 54,0,50,0],
        [45,0,0,45, 0,0,52,0, 45,0,49,0, 52,0,45,0]
      ],
      menuBell: [
        [74,0,0,0, 78,0,81,0, 0,0,78,0, 76,0,0,0],
        [71,0,0,0, 74,0,78,0, 0,0,74,0, 73,0,0,0]
      ],
      calmMotif: [
        [74,0,0,78, 0,0,81,0, 85,0,81,0, 78,0,74,0],
        [71,0,0,74, 0,0,78,0, 81,0,78,0, 74,0,0,0],
        [71,0,0,74, 0,0,79,0, 78,0,74,0, 71,0,73,0],
        [73,0,76,0, 81,0,78,0, 76,0,0,73, 74,0,76,0],
        [74,0,0,78, 0,0,81,0, 86,0,85,0, 81,0,78,0],
        [73,0,0,76, 0,0,81,0, 85,0,81,0, 78,0,0,0],
        [74,0,79,0, 83,0,81,0, 78,0,74,0, 71,0,74,0],
        [76,0,81,0, 85,0,81,0, 78,0,76,0, 74,0,0,0]
      ],
      shieldLead: [
        [86,0,86,90, 0,88,86,0, 85,0,86,90, 0,0,93,0],
        [83,0,83,86, 0,85,83,0, 81,0,83,86, 0,0,81,0],
        [83,0,86,0, 91,0,90,0, 86,0,83,86, 0,85,83,0],
        [85,0,88,0, 93,0,90,88, 85,0,81,0, 85,86,88,0],
        [86,0,86,90, 0,88,86,0, 90,0,93,97, 0,93,90,0],
        [85,0,85,88, 0,86,85,0, 88,0,93,95, 0,93,88,0],
        [95,0,91,0, 90,0,91,93, 90,0,86,0, 83,0,86,0],
        [88,0,90,93, 0,90,88,85, 88,0,85,0, 81,0,85,0]
      ]
    },
    whimsy: {
      bpm: 120,
      chords: [
        [48, 52, 55, 59], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 64],
        [52, 55, 59, 62], [57, 60, 64, 67], [50, 53, 57, 60], [55, 60, 62, 65]
      ],
      bassLine: [
        [36,0,0,36, 0,0,43,0, 36,0,48,0, 43,0,40,0],
        [45,0,0,45, 0,0,52,0, 45,0,48,0, 47,0,43,0],
        [41,0,0,41, 0,0,48,0, 41,0,53,0, 48,0,45,0],
        [43,0,0,43, 0,0,50,0, 43,0,47,0, 50,0,43,0],
        [40,0,0,40, 0,0,47,0, 40,0,52,0, 47,0,43,0],
        [45,0,0,45, 0,0,52,0, 45,0,55,0, 52,0,48,0],
        [38,0,0,38, 0,0,45,0, 38,0,50,0, 45,0,41,0],
        [43,0,0,43, 0,0,50,0, 43,0,47,0, 50,0,55,0]
      ],
      menuBell: [
        [72,0,76,0, 0,79,0,0, 76,0,0,74, 72,0,0,0],
        [76,0,79,0, 0,84,0,0, 81,0,0,79, 76,0,0,0]
      ],
      calmMotif: [
        [72,0,76,79, 0,0,84,0, 79,0,76,0, 74,0,72,0],
        [72,0,76,81, 0,0,79,0, 76,0,72,0, 69,0,0,0],
        [69,0,72,77, 0,0,76,0, 72,0,74,0, 76,0,79,0],
        [74,0,79,0, 83,0,79,0, 76,0,74,0, 72,0,0,0],
        [76,0,79,83, 0,0,86,0, 83,0,79,0, 76,0,79,0],
        [81,0,79,76, 0,0,84,0, 81,0,76,0, 72,0,0,0],
        [74,0,77,81, 0,0,79,0, 77,0,74,0, 72,0,74,0],
        [76,0,79,83, 0,0,84,0, 83,0,79,0, 74,0,0,0]
      ],
      shieldLead: [
        [84,0,88,91, 0,88,96,0, 91,0,88,84, 0,86,88,0],
        [81,0,84,88, 0,84,93,0, 91,0,88,84, 0,0,81,0],
        [77,0,81,84, 0,88,84,0, 81,0,84,86, 0,88,91,0],
        [86,0,91,0, 95,0,91,88, 86,0,83,0, 86,88,91,0],
        [88,0,91,95, 0,91,98,0, 95,0,91,88, 0,91,95,0],
        [93,0,91,88, 0,84,96,0, 93,0,88,84, 0,0,88,0],
        [86,0,89,93, 0,91,89,0, 86,0,84,86, 0,89,93,0],
        [91,0,95,98, 0,95,91,88, 91,0,86,0, 83,0,86,0]
      ]
    }
  };

  if (!TRACKS[currentTrack]) currentTrack = 'bells';

  function playBellTone(freq, time, dur, gainVal, bus, brightness = 2.0) {
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, time);

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * brightness, time);

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, time);
    g1.gain.linearRampToValueAtTime(gainVal, time + 0.006);
    g1.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, time);
    g2.gain.linearRampToValueAtTime(gainVal * 0.3, time + 0.003);
    g2.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.38);

    osc1.connect(g1); g1.connect(bus);
    osc2.connect(g2); g2.connect(bus);
    osc1.start(time); osc1.stop(time + dur + 0.03);
    osc2.start(time); osc2.stop(time + dur * 0.42 + 0.02);
  }

  function playChordStab(notes, time, dur, gainVal, bus) {
    notes.forEach((m, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(midiToHz(m), time);
      osc.detune.value = (idx - 1.5) * 4;

      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(2400, time);
      flt.frequency.exponentialRampToValueAtTime(780, time + dur);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(gainVal, time + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

      osc.connect(flt); flt.connect(g); g.connect(bus);
      osc.start(time); osc.stop(time + dur + 0.03);
    });
  }

  function playPadChord(notes, time, dur, gainVal, bus, type = 'triangle') {
    notes.forEach((m) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(midiToHz(m), time);
      osc.detune.value = (Math.random() - 0.5) * 9;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(gainVal, time + dur * 0.2);
      g.gain.setValueAtTime(gainVal * 0.85, time + dur * 0.78);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur * 1.04);

      osc.connect(g);
      g.connect(bus);
      osc.start(time);
      osc.stop(time + dur * 1.08);
    });
  }

  function playRim(time, gainVal, bus) {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(840, time);
    osc.frequency.exponentialRampToValueAtTime(340, time + 0.025);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainVal, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.032);
    osc.connect(g); g.connect(bus);
    osc.start(time); osc.stop(time + 0.04);
  }

  function playShieldSynth(freq, time, dur, gainVal, bus, wave = 'sawtooth') {
    [-7, 7].forEach((det) => {
      const osc = ctx.createOscillator();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, time);
      osc.detune.value = det;

      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(3600, time);
      flt.frequency.exponentialRampToValueAtTime(1400, time + dur);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(gainVal, time + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

      osc.connect(flt); flt.connect(g); g.connect(bus);
      osc.start(time); osc.stop(time + dur + 0.03);
    });
  }

  function playKick(time, gainVal, bus) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(152, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainVal, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.17);
    osc.connect(g); g.connect(bus);
    osc.start(time); osc.stop(time + 0.19);
  }

  function playSnare(time, gainVal, bus) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.value = 2200;
    flt.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainVal, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);
    src.connect(flt); flt.connect(g); g.connect(bus);
    src.start(time, Math.random() * 0.2, 0.14);

    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(215, time);
    body.frequency.exponentialRampToValueAtTime(125, time + 0.05);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(gainVal * 0.5, time);
    bg.gain.exponentialRampToValueAtTime(0.0001, time + 0.06);
    body.connect(bg); bg.connect(bus);
    body.start(time); body.stop(time + 0.07);
  }

  function playHat(time, gainVal, dur, bus) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = 'highpass';
    flt.frequency.value = 7800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainVal, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    src.connect(flt); flt.connect(g); g.connect(bus);
    src.start(time, Math.random() * 0.3, dur + 0.01);
  }

  function scheduleStep(step, time) {
    const t = TRACKS[currentTrack];
    const stepDur = (60 / t.bpm) / 4;
    const bar = Math.floor(step / 16) % 8;
    const pos = step % 16;

    // MENU stem
    if (pos === 0) {
      playPadChord(t.chords[bar], time, stepDur * 16, 0.042, menuBus, 'sine');
    }
    const menuNote = t.menuBell[bar % 2][pos];
    if (menuNote) {
      playBellTone(midiToHz(menuNote), time, stepDur * 5.2, 0.09, menuBus, 2.0);
    }

    // GAMEPLAY stem
    if (pos === 0) {
      playPadChord(t.chords[bar], time, stepDur * 16, 0.032, calmBus, 'sine');
    }
    if (pos === 0 || pos === 3 || pos === 6 || pos === 10 || pos === 14) {
      playChordStab(t.chords[bar], time, stepDur * 2.4, (pos === 0 || pos === 6) ? 0.048 : 0.032, calmBus);
    }
    const bNote = t.bassLine[bar][pos];
    if (bNote) {
      const bo = ctx.createOscillator();
      bo.type = 'triangle';
      bo.frequency.setValueAtTime(midiToHz(bNote), time);
      const bf = ctx.createBiquadFilter();
      bf.type = 'lowpass';
      bf.frequency.setValueAtTime(620, time);
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.0001, time);
      bg.gain.linearRampToValueAtTime(pos === 0 ? 0.25 : 0.17, time + 0.01);
      bg.gain.exponentialRampToValueAtTime(0.0001, time + stepDur * 2.8);
      bo.connect(bf); bf.connect(bg); bg.connect(calmBus);
      bo.start(time); bo.stop(time + stepDur * 3.0);
    }
    const calmNote = t.calmMotif[bar][pos];
    if (calmNote) {
      if (currentTrack === 'whimsy') {
        playBellTone(midiToHz(calmNote), time, stepDur * 2.6, 0.085, calmBus, 2.0);
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.setValueAtTime(midiToHz(calmNote), time);
        const flt = ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.setValueAtTime(1750, time);
        flt.frequency.exponentialRampToValueAtTime(650, time + stepDur * 1.6);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(0.036, time + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, time + stepDur * 1.8);
        osc.connect(flt); flt.connect(g); g.connect(calmBus);
        osc.start(time); osc.stop(time + stepDur * 1.9);
      } else {
        playBellTone(midiToHz(calmNote), time, stepDur * 3.0, 0.115, calmBus, currentTrack === 'liquid' ? 3.0 : 2.0);
      }
    }
    if (pos === 0 || pos === 8) playKick(time, 0.17, calmBus);
    if (pos === 4 || pos === 12) playRim(time, 0.085, calmBus);
    if (pos % 4 === 2) playHat(time, 0.042, 0.04, calmBus);
    if (pos === 15) playHat(time, 0.025, 0.025, calmBus);

    // SHIELD BOOST stem
    if (currentTrack === 'liquid') {
      if (pos === 0 || pos === 10) playKick(time, 0.36, shieldBus);
      if (pos === 4 || pos === 12) playSnare(time, 0.24, shieldBus);
      if (pos === 7 || pos === 9 || pos === 15) playSnare(time, 0.085, shieldBus);
      if (pos % 2 === 0) playHat(time, pos % 4 === 2 ? 0.09 : 0.048, 0.055, shieldBus);
    } else {
      if (pos === 0 || pos === 4 || pos === 8 || pos === 12) playKick(time, 0.34, shieldBus);
      if (pos === 4 || pos === 12) playSnare(time, 0.22, shieldBus);
      if (pos % 2 === 1 || pos % 4 === 2) playHat(time, pos % 4 === 2 ? 0.085 : 0.045, 0.05, shieldBus);
    }

    if (pos === 2 || pos === 6 || pos === 10 || pos === 14) {
      playChordStab(t.chords[bar].map((n) => n + 12), time, stepDur * 1.7, 0.036, shieldBus);
    }

    if (pos % 2 === 0) {
      const rootNote = t.bassLine[bar][0];
      const bo = ctx.createOscillator();
      bo.type = 'sawtooth';
      const oct = (pos === 2 || pos === 6 || pos === 10 || pos === 14) ? 12 : 0;
      bo.frequency.setValueAtTime(midiToHz(rootNote + oct), time);
      const bf = ctx.createBiquadFilter();
      bf.type = 'lowpass';
      bf.frequency.setValueAtTime(1250, time);
      bf.frequency.exponentialRampToValueAtTime(340, time + stepDur * 1.5);
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.125, time);
      bg.gain.exponentialRampToValueAtTime(0.0001, time + stepDur * 1.6);
      bo.connect(bf); bf.connect(bg); bg.connect(shieldBus);
      bo.start(time); bo.stop(time + stepDur * 1.7);
    }

    const leadNote = t.shieldLead[bar][pos];
    if (leadNote) {
      playBellTone(midiToHz(leadNote), time, stepDur * 2.3, 0.115, shieldBus, 2.0);
      playShieldSynth(midiToHz(leadNote), time, stepDur * 1.85, 0.038, shieldBus, currentTrack === 'whimsy' ? 'square' : 'sawtooth');
    }
  }

  function tickScheduler() {
    if (!ctx) return;
    const stepDur = (60 / TRACKS[currentTrack].bpm) / 4;
    while (nextNoteTime < ctx.currentTime + 0.12) {
      scheduleStep(stepIndex, nextNoteTime);
      nextNoteTime += stepDur;
      stepIndex = (stepIndex + 1) % 128;
    }
  }

  function startLoop() {
    if (!init()) return;
    if (!isRunning) {
      isRunning = true;
      stepIndex = 0;
      nextNoteTime = ctx.currentTime + 0.04;
      schedulerId = setInterval(tickScheduler, 25);
    }
  }

  function stopLoop() {
    isRunning = false;
    if (schedulerId) {
      clearInterval(schedulerId);
      schedulerId = null;
    }
    currentState = 'stopped';
    if (ctx) {
      const now = ctx.currentTime;
      menuBus.gain.setTargetAtTime(0.0001, now, 0.08);
      calmBus.gain.setTargetAtTime(0.0001, now, 0.08);
      shieldBus.gain.setTargetAtTime(0.0001, now, 0.08);
    }
    if (onStateChange) onStateChange(currentState);
  }

  function setState(state) {
    if (state === 'stopped') {
      stopLoop();
      return;
    }
    startLoop();
    if (!ctx) return;
    currentState = state;
    const now = ctx.currentTime;

    menuBus.gain.cancelScheduledValues(now);
    calmBus.gain.cancelScheduledValues(now);
    shieldBus.gain.cancelScheduledValues(now);
    calmFilter.frequency.cancelScheduledValues(now);

    if (state === 'menu') {
      menuBus.gain.setTargetAtTime(0.85, now, 0.25);
      calmBus.gain.setTargetAtTime(0.0001, now, 0.25);
      shieldBus.gain.setTargetAtTime(0.0001, now, 0.22);
    } else if (state === 'calm') {
      menuBus.gain.setTargetAtTime(0.0001, now, 0.22);
      calmBus.gain.setTargetAtTime(0.92, now, 0.22);
      calmFilter.frequency.setTargetAtTime(1900, now, 0.25);
      shieldBus.gain.setTargetAtTime(0.0001, now, 0.30);
    } else if (state === 'shield') {
      menuBus.gain.setTargetAtTime(0.0001, now, 0.12);
      calmBus.gain.setTargetAtTime(0.82, now, 0.12);
      calmFilter.frequency.setTargetAtTime(4200, now, 0.14);
      shieldBus.gain.setTargetAtTime(0.88, now, 0.10);
    }
    if (onStateChange) onStateChange(currentState);
  }

  // Heavy Glass Burst SFX with ascending pentatonic combo pitch
  function playHeavyGlassBurst(resetCombo = false) {
    if (!init()) return;
    const now = ctx.currentTime;
    const nowMs = performance.now();
    if (resetCombo || nowMs - lastSmashTime > 520) {
      comboIndex = 0;
    } else {
      comboIndex = Math.min(8, comboIndex + 1);
    }
    lastSmashTime = nowMs;

    const pentatonic = [0, 2, 4, 7, 9, 12, 14, 16, 19];
    const pitchMult = Math.pow(2, pentatonic[comboIndex] / 12);

    const sfxBus = ctx.createGain();
    sfxBus.gain.value = 0.92;
    sfxBus.connect(compressor);

    const verb = ctx.createGain();
    verb.gain.value = 0.28;
    sfxBus.connect(verb);
    verb.connect(reverbNode);

    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(340 * pitchMult, now);
    thud.frequency.exponentialRampToValueAtTime(95, now + 0.065);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.32, now);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);
    thud.connect(tg); tg.connect(sfxBus);
    thud.start(now); thud.stop(now + 0.08);

    function nBurst(offset, dur, type, freq, q, gainVal) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const flt = ctx.createBiquadFilter();
      flt.type = type;
      flt.frequency.setValueAtTime(Math.min(16000, freq * pitchMult), now + offset);
      flt.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now + offset);
      g.gain.linearRampToValueAtTime(gainVal, now + offset + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
      src.connect(flt); flt.connect(g); g.connect(sfxBus);
      src.start(now + offset, Math.random() * 0.4, dur + 0.02);
    }

    nBurst(0, 0.045, 'bandpass', 2800, 1.4, 0.56);
    nBurst(0.005, 0.075, 'highpass', 4200, 1.0, 0.42);

    const freqs = [1820, 2410, 2990, 3780, 4690, 5840, 7100, 8250];
    freqs.forEach((f, idx) => {
      const d = idx < 2 ? 0.004 : 0.012 + Math.random() * 0.09;
      const dur = 0.12 + Math.random() * 0.18;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      const targetF = Math.min(14500, f * pitchMult * (0.93 + Math.random() * 0.14));
      osc.frequency.setValueAtTime(targetF, now + d);
      osc.frequency.exponentialRampToValueAtTime(targetF * 0.992, now + d + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now + d);
      g.gain.linearRampToValueAtTime(0.15 / (1 + idx * 0.1), now + d + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, now + d + dur);
      osc.connect(g); g.connect(sfxBus);
      osc.start(now + d); osc.stop(now + d + dur + 0.02);
    });
  }

  function playPowerUp(type) {
    if (!init()) return;
    const now = ctx.currentTime;
    const map = {
      shield: [64, 71, 76, 83],
      gravity: [60, 67, 72, 79],
      minimize: [69, 76, 81],
      timewarp: [74, 69, 64, 76],
      life: [65, 69, 72, 77, 81]
    };
    const notes = map[type] || [64, 71, 76];
    notes.forEach((m, i) => {
      playBellTone(midiToHz(m), now + i * 0.048, 0.42, 0.16, compressor, 2.0);
    });
  }

  function playLifeLost() {
    if (!init()) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(92, now + 0.24);
    const flt = ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = 950;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.26, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    osc.connect(flt); flt.connect(g); g.connect(compressor);
    osc.start(now); osc.stop(now + 0.28);
    playHeavyGlassBurst(true);
  }

  function playGameOver() {
    if (!init()) return;
    const now = ctx.currentTime;
    [69, 64, 60, 53].forEach((m, i) => {
      playBellTone(midiToHz(m), now + i * 0.11, 0.55, 0.14, compressor, 1.5);
    });
  }

  function playLevelUp() {
    if (!init()) return;
    const now = ctx.currentTime;
    [72, 79, 84].forEach((m, i) => {
      playBellTone(midiToHz(m), now + i * 0.065, 0.45, 0.11, compressor, 2.0);
    });
  }

  function setTrack(name) {
    if (!TRACKS[name]) return;
    currentTrack = name;
    safeWritePref('sinuous.track', name);
  }

  function setVolume(v) {
    volume = Math.max(0, Math.min(1, v));
    safeWritePref('sinuous.volume', volume.toFixed(2));
    if (masterGain && !isMuted) {
      masterGain.gain.setTargetAtTime(volume, ctx.currentTime, 0.03);
    }
  }

  function toggleMute() {
    isMuted = !isMuted;
    safeWritePref('sinuous.muted', isMuted ? '1' : '0');
    if (masterGain) {
      masterGain.gain.setTargetAtTime(isMuted ? 0 : volume, ctx.currentTime, 0.03);
    }
    return isMuted;
  }

  return {
    init,
    setState,
    stopLoop,
    setTrack,
    setVolume,
    toggleMute,
    playHeavyGlassBurst,
    playPowerUp,
    playLifeLost,
    playGameOver,
    playLevelUp,
    getTrack: () => currentTrack,
    getVolume: () => volume,
    isMuted: () => isMuted,
    getState: () => currentState,
    setOnStateChange: (fn) => { onStateChange = fn; }
  };
})();
