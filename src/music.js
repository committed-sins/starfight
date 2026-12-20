// Procedural background music: composed live with Web Audio, no audio files.
// A step sequencer plays 16th notes a little ahead of time on the audio clock. Every world has its own key,
// tempo and chord progressions; the menu gets a calm arrangement, a match adds bass and drums, and recent
// shooting raises the intensity. Sections of 8 bars change the arrangement so the music does not loop audibly.

const STYLES = {
  // root: MIDI note of the key; chords: [semitones above root, quality]; scale: for the lead line
  meadow: {
    bpm: 92, root: 50, wave: 'sawtooth', padCut: 1100, arpWave: 'triangle',
    scale: [0, 2, 3, 5, 7, 9, 10],
    progressions: [
      [[0, 'm'], [8, 'M'], [3, 'M'], [10, 'M']],
      [[0, 'm'], [10, 'M'], [8, 'M'], [10, 'M']],
      [[0, 'm'], [5, 'm'], [8, 'M'], [7, 'M']],
    ],
  },
  desert: {
    bpm: 100, root: 52, wave: 'sawtooth', padCut: 1300, arpWave: 'square',
    scale: [0, 1, 4, 5, 7, 8, 10],
    progressions: [
      [[0, 'M'], [1, 'M'], [0, 'M'], [10, 'm']],
      [[0, 'M'], [1, 'M'], [3, 'M'], [1, 'M']],
      [[0, 'M'], [5, 'm'], [1, 'M'], [0, 'M']],
    ],
  },
  // Geisterstadt: slow, dark, phrygian
  city: {
    bpm: 84, root: 47, wave: 'triangle', padCut: 800, arpWave: 'sine',
    scale: [0, 1, 3, 5, 7, 8, 10],
    progressions: [
      [[0, 'm'], [1, 'M'], [0, 'm'], [8, 'M']],
      [[0, 'm'], [5, 'm'], [1, 'M'], [0, 'm']],
      [[0, 'm'], [8, 'M'], [5, 'm'], [1, 'M']],
    ],
  },
  // night version: slower and lower
  citynight: {
    bpm: 72, root: 45, wave: 'triangle', padCut: 650, arpWave: 'sine',
    scale: [0, 1, 3, 5, 7, 8, 10],
    progressions: [
      [[0, 'm'], [1, 'M'], [0, 'm'], [8, 'M']],
      [[0, 'm'], [8, 'M'], [5, 'm'], [1, 'M']],
    ],
  },
  winter: {
    bpm: 78, root: 45, wave: 'triangle', padCut: 900, arpWave: 'sine',
    scale: [0, 2, 3, 5, 7, 8, 10],
    progressions: [
      [[0, 'm'], [8, 'M'], [3, 'M'], [7, 'm']],
      [[0, 'm'], [5, 'm'], [8, 'M'], [7, 'M']],
      [[0, 'm'], [3, 'M'], [10, 'M'], [8, 'M']],
    ],
  },
};

const QUALITY = { m: [0, 3, 7], M: [0, 4, 7] };

// arpeggio patterns: index into the chord tones over two octaves, null = rest
const ARPS = [
  [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1, 2, 3],
  [0, null, 2, null, 1, null, 3, null, 2, null, 4, null, 3, null, 1, null],
  [0, 2, 4, 2, 1, 3, 5, 3, 0, 2, 4, 2, 1, 3, 5, 3],
  [4, null, 3, 2, null, 1, 2, null, 4, null, 3, 2, null, 1, 0, null],
];
const BASS = [
  [0, null, null, 0, null, null, 0, null, 0, null, null, 0, null, 0, null, null],
  [0, null, 0, null, null, null, 0, null, 0, null, 0, null, null, 7, null, 12],
  [0, null, null, null, null, null, 0, null, null, null, 0, null, null, null, null, null],
];

const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export class Music {
  constructor(audio) {
    this.a = audio;
    const ctx = this.ctx = audio.ctx;
    this.volume = Number(localStorage.getItem('sf-music') ?? 0.5);
    this.mode = 'menu';
    this.style = STYLES.meadow;
    this.intensity = 0;            // 0..1, raised by fighting, decays by itself
    this.bus = ctx.createGain(); this.bus.gain.value = 0.0001;
    this.duckGain = ctx.createGain();
    this.bus.connect(this.duckGain).connect(audio.master);
    // dotted-eighth echo for the arpeggio, darkened in the feedback path
    this.delay = ctx.createDelay(2);
    const fb = ctx.createGain(); fb.gain.value = 0.32;
    const dl = ctx.createBiquadFilter(); dl.type = 'lowpass'; dl.frequency.value = 2400;
    this.delay.connect(dl).connect(fb).connect(this.delay);
    const wet = ctx.createGain(); wet.gain.value = 0.45;
    dl.connect(wet).connect(this.bus);
    this.verbSend = ctx.createGain(); this.verbSend.gain.value = 0.5;
    this.verbSend.connect(audio.verb);
    this.timer = null;
    this.resetSong();
    this.applyVolume();
  }

  resetSong() {
    this.step = 0; this.bar = 0; this.section = 0;
    this.prog = pick(this.style.progressions);
    this.arp = pick(ARPS); this.bass = pick(BASS);
    this.leadNote = 4;
    this.nextTime = this.ctx.currentTime + 0.1;
    this.delay.delayTime.setValueAtTime(3 * this.stepDur, this.ctx.currentTime);
  }

  get stepDur() { return 60 / this.style.bpm / 4; }

  setStyle(kind) {
    const s = STYLES[kind] || STYLES.meadow;
    if (s === this.style) return;
    this.style = s;
    this.resetSong();
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.section = 0; // the arrangement changes right away, chords and tempo keep running

  }

  // called when the player shoots or gets hit
  excite(amount = 0.15) { this.intensity = Math.min(1, this.intensity + amount); }

  // lower the music for a moment (e.g. while the end-of-match jingle plays)
  duck(seconds) {
    const g = this.duckGain.gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(0.15, now, 0.1);
    g.setTargetAtTime(1, now + seconds, 1.2);
  }

  setVolume(v) {
    this.volume = v; localStorage.setItem('sf-music', String(v));
    this.applyVolume();
  }

  applyVolume() {
    const on = this.volume > 0.001;
    this.bus.gain.setTargetAtTime(on ? this.volume * 0.55 : 0.0001, this.ctx.currentTime, 0.3);
    if (on && !this.timer) {
      this.nextTime = Math.max(this.nextTime, this.ctx.currentTime + 0.05);
      this.timer = setInterval(() => this.schedule(), 50);
    } else if (!on && this.timer) {
      clearInterval(this.timer); this.timer = null; // music off costs no CPU at all
    }
  }

  schedule() {
    if (this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    // after the tab was in the background, skip ahead instead of playing a burst of old notes
    if (this.nextTime < now - 0.05) this.nextTime = now + 0.05;
    this.intensity = Math.max(0, this.intensity - 0.05 / 9);
    while (this.nextTime < now + 0.3) {
      this.playStep(this.step, this.nextTime);
      this.nextTime += this.stepDur;
      if (++this.step === 16) { this.step = 0; this.nextBar(); }
    }
  }

  nextBar() {
    this.bar++;
    if (this.bar % 8 === 0) {
      this.section++;
      // vary the song: new progression now and then, new arpeggio and bass figure every section
      if (Math.random() < 0.5) this.prog = pick(this.style.progressions);
      this.arp = pick(ARPS); this.bass = pick(BASS);
    }
  }

  // which instruments play in the current section
  layers() {
    const s = this.section % 4;
    if (this.mode === 'match') {
      const hot = this.intensity > 0.35;
      return [
        { pad: 1, arp: 1, bass: 1, kick: 1, snare: 0, hat: 1, lead: 0 },
        { pad: 1, arp: 1, bass: 1, kick: 1, snare: 1, hat: 1, lead: 1 },
        { pad: 1, arp: 1, bass: hot ? 1 : 0, kick: hot ? 1 : 0, snare: 0, hat: 1, lead: 0 },
        { pad: 1, arp: 1, bass: 1, kick: 1, snare: 1, hat: 1, lead: 1 },
      ][s];
    }
    return [
      { pad: 1, arp: 0, bass: 0, lead: 0 },
      { pad: 1, arp: 1, bass: 1, lead: 0 },
      { pad: 1, arp: 1, bass: 1, lead: 1 },
      { pad: 1, arp: 0, bass: 1, lead: 1 },
    ][s];
  }

  playStep(step, t) {
    const st = this.style, L = this.layers();
    const [off, q] = this.prog[this.bar % this.prog.length];
    const chord = QUALITY[q].map((i) => i + off);
    const lastBar = this.bar % 8 === 7;
    if (step === 0 && L.pad) this.pad(chord, t);
    if (L.arp) {
      const i = this.arp[step];
      if (i != null && !(this.mode === 'menu' && step % 2)) {
        const n = st.root + 24 + chord[i % 3] + 12 * Math.floor(i / 3);
        this.pluck(n, t, 0.11 + 0.05 * this.intensity, st.arpWave);
      }
    }
    if (L.bass) {
      if (this.mode === 'menu') { if (step === 0) this.bassNote(st.root - 12 + off, t, this.stepDur * 14, 0.22); }
      else { const b = this.bass[step]; if (b != null) this.bassNote(st.root - 12 + off + b, t, this.stepDur * 1.6, 0.3); }
    }
    if (L.lead && (step === 0 || step === 6 || step === 10) && Math.random() < 0.6) this.lead(chord, t);
    if (this.mode !== 'match') return;
    const hot = this.intensity > 0.35;
    if (L.kick && (step === 0 || step === 10 || (hot && step === 7))) this.kick(t);
    if (L.snare && step === 8) this.snare(t);
    if (L.hat && (step % 2 === 0 || hot)) this.hat(t, step % 4 === 2 ? 0.07 : 0.035);
    if (lastBar && L.snare && step >= 12) this.tom(t, 220 - (step - 12) * 30);
  }

  // ---------------- instruments ----------------
  env(t, a, d, g, rel) {
    const e = this.ctx.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(g, t + a);
    e.gain.setValueAtTime(g, t + a + d);
    e.gain.exponentialRampToValueAtTime(0.0001, t + a + d + rel);
    return e;
  }

  pad(chord, t) {
    const ctx = this.ctx, st = this.style, bar = this.stepDur * 16;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.7;
    const cut = st.padCut * (this.mode === 'match' ? 1.2 : 1) * (1 + 0.6 * this.intensity);
    f.frequency.setValueAtTime(cut * 0.6, t);
    f.frequency.linearRampToValueAtTime(cut, t + bar * 0.5);
    f.frequency.linearRampToValueAtTime(cut * 0.7, t + bar);
    const e = this.env(t, bar * 0.3, bar * 0.55, 0.08, bar * 0.45);
    f.connect(e); e.connect(this.bus); e.connect(this.verbSend);
    for (const i of chord) {
      // voice the chord between A3 and G#4, so the chords move smoothly into each other
      let n = st.root + 12 + i; while (n < 57) n += 12; while (n > 68) n -= 12;
      for (const det of [-7, 7]) {
        const o = ctx.createOscillator(); o.type = st.wave; o.frequency.value = midiHz(n); o.detune.value = det;
        o.connect(f); o.start(t); o.stop(t + bar * 1.35);
      }
    }
  }

  pluck(n, t, g, wave) {
    const ctx = this.ctx, o = ctx.createOscillator(); o.type = wave; o.frequency.value = midiHz(n);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(1800 + 2500 * this.intensity, t); f.frequency.exponentialRampToValueAtTime(500, t + 0.25);
    const e = this.env(t, 0.004, 0.02, wave === 'square' ? g * 0.5 : g, 0.28);
    o.connect(f).connect(e); e.connect(this.bus); e.connect(this.delay);
    o.start(t); o.stop(t + 0.35);
  }

  bassNote(n, t, d, g) {
    const ctx = this.ctx, e = this.env(t, 0.01, d * 0.5, g, d * 0.5);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420;
    f.connect(e).connect(this.bus);
    for (const [type, mul, lvl] of [['triangle', 1, 1], ['sine', 0.5, 0.8]]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = midiHz(n) * mul;
      const lg = ctx.createGain(); lg.gain.value = lvl;
      o.connect(lg).connect(f); o.start(t); o.stop(t + d + 0.05);
    }
  }

  lead(chord, t) {
    // stepwise melody over the scale, landing on chord tones on the downbeat
    const st = this.style, sc = st.scale;
    if (Math.random() < 0.5) this.leadNote = Math.floor(Math.random() * 3) * 2;           // jump to a chord-ish degree
    else this.leadNote = Math.max(0, Math.min(9, this.leadNote + (Math.random() < 0.5 ? -1 : 1)));
    const deg = this.leadNote, n = st.root + 24 + sc[deg % 7] + 12 * Math.floor(deg / 7);
    const ctx = this.ctx, d = this.stepDur * (4 + Math.floor(Math.random() * 3));
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = midiHz(n);
    const vib = ctx.createOscillator(); vib.frequency.value = 5.2;
    const vg = ctx.createGain(); vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(5, t + d);
    vib.connect(vg).connect(o.detune);
    const e = this.env(t, 0.06, d * 0.6, 0.07, d * 0.6);
    o.connect(e); e.connect(this.bus); e.connect(this.delay); e.connect(this.verbSend);
    o.start(t); vib.start(t); o.stop(t + d * 1.3); vib.stop(t + d * 1.3);
  }

  kick(t) {
    const ctx = this.ctx, o = ctx.createOscillator();
    o.frequency.setValueAtTime(115, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.18);
    const e = this.env(t, 0.003, 0.02, 0.5, 0.25);
    o.connect(e).connect(this.bus); o.start(t); o.stop(t + 0.32);
  }

  noiseHit(t, type, f, q, g, d) {
    const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = this.a.white;
    const flt = ctx.createBiquadFilter(); flt.type = type; flt.frequency.value = f; flt.Q.value = q;
    const e = this.env(t, 0.002, 0.005, g, d);
    s.connect(flt).connect(e).connect(this.bus);
    s.start(t, Math.random() * 1.5, d + 0.03);
    return e;
  }

  snare(t) {
    const e = this.noiseHit(t, 'bandpass', 1900, 0.8, 0.22, 0.16);
    e.connect(this.verbSend);
    const o = this.ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    const g = this.env(t, 0.002, 0.01, 0.15, 0.08);
    o.connect(g).connect(this.bus); o.start(t); o.stop(t + 0.12);
  }

  hat(t, g) { this.noiseHit(t, 'highpass', 7500, 0.7, g, 0.035); }

  tom(t, f) {
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.15);
    const e = this.env(t, 0.003, 0.02, 0.22, 0.16);
    o.connect(e).connect(this.bus); e.connect(this.verbSend); o.start(t); o.stop(t + 0.22);
  }
}
