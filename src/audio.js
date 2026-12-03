// Procedural sound with the Web Audio API: no audio files, everything is synthesised.
// Sounds of other fighters are placed in space (distance, left/right, muffling, speed of sound).
const SPEED_OF_SOUND = 340;

const GUNS = {
  //       crack band, body lowpass/decay, thump from→to/dur, tail decay, loudness
  rifle: { crack: 2600, crackDur: 0.07, body: 1000, bodyDur: 0.22, th0: 150, th1: 45, thDur: 0.14, tail: 0.7, vol: 1 },
  smg: { crack: 3400, crackDur: 0.045, body: 1500, bodyDur: 0.13, th0: 190, th1: 70, thDur: 0.09, tail: 0.4, vol: 0.75 },
  dmr: { crack: 2000, crackDur: 0.1, body: 750, bodyDur: 0.38, th0: 115, th1: 32, thDur: 0.24, tail: 1.2, vol: 1.25 },
  burst: { crack: 2800, crackDur: 0.06, body: 1100, bodyDur: 0.18, th0: 160, th1: 50, thDur: 0.12, tail: 0.6, vol: 0.95 },
  shotgun: { crack: 1500, crackDur: 0.09, body: 600, bodyDur: 0.42, th0: 90, th1: 28, thDur: 0.3, tail: 1.1, vol: 1.35, cycle: 'pump' },
  lmg: { crack: 2300, crackDur: 0.07, body: 900, bodyDur: 0.24, th0: 130, th1: 40, thDur: 0.16, tail: 0.75, vol: 1.05 },
  sniper: { crack: 1800, crackDur: 0.12, body: 650, bodyDur: 0.5, th0: 100, th1: 26, thDur: 0.3, tail: 1.6, vol: 1.5, cycle: 'bolt' },
};

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.volume = Number(localStorage.getItem('sf-vol') ?? 0.8);
    this.lx = 0; this.ly = 0; this.lz = 0; this.yaw = 0;
    this.voiceEnds = [];
    this.lastImpact = 0;
    this.ambience = null;
    this.ambienceKind = null;
    this.birdT = 3;
  }

  // must be called from a user gesture (browsers block audio before that)
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = this.ctx = new AC();
      this.master = ctx.createGain();
      this.master.gain.value = this.volume;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 5; comp.attack.value = 0.003; comp.release.value = 0.2;
      this.master.connect(comp).connect(ctx.destination);
      this.sfx = ctx.createGain(); this.sfx.connect(this.master);
      this.amb = ctx.createGain(); this.amb.gain.value = 0.9; this.amb.connect(this.master);
      // short reverb for the outdoor tail
      this.verb = ctx.createConvolver();
      this.verb.buffer = this.makeImpulse(1.6);
      const vg = ctx.createGain(); vg.gain.value = 0.35;
      this.verb.connect(vg).connect(this.master);
      this.white = this.makeNoise(2, 'white');
      this.brown = this.makeNoise(4, 'brown');
      if (this.ambienceKind) this.setAmbience(this.ambienceKind);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setVolume(v) {
    this.volume = v; localStorage.setItem('sf-vol', String(v));
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  setListener(pos, yaw) { this.lx = pos.x; this.ly = pos.y; this.lz = pos.z; this.yaw = yaw; }

  makeNoise(seconds, kind) {
    const ctx = this.ctx, n = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return buf;
  }

  makeImpulse(seconds) {
    const ctx = this.ctx, n = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2) * (i < 600 ? i / 600 : 1);
    }
    return buf;
  }

  get ready() { return this.ctx && this.ctx.state === 'running'; }

  // Voice limit: keeps phones from choking on dozens of overlapping sounds.
  busy(dur, important) {
    const now = this.ctx.currentTime;
    this.voiceEnds = this.voiceEnds.filter((t) => t > now);
    if (!important && this.voiceEnds.length > 26) return true;
    this.voiceEnds.push(now + dur);
    return false;
  }

  // Output chain for a sound at a world position (null = at the listener).
  // Returns { node, t0 } or null when the sound is too far away or too many are playing.
  out(pos, vol, { range = 120, dur = 0.5, important = false, verb = 0.25 } = {}) {
    if (!this.ready) return null;
    const ctx = this.ctx;
    let gain = vol, pan = 0, lp = 20000, delay = 0;
    if (pos) {
      const dx = pos.x - this.lx, dy = (pos.y ?? this.ly) - this.ly, dz = pos.z - this.lz;
      const d = Math.hypot(dx, dy, dz);
      if (d > range) return null;
      gain *= 1 / (1 + Math.pow(d / 9, 1.25));
      // the camera looks along (cos yaw, sin yaw); its right side is (-sin yaw, cos yaw)
      const rx = -Math.sin(this.yaw), rz = Math.cos(this.yaw);
      pan = d > 0.5 ? Math.max(-1, Math.min(1, (dx * rx + dz * rz) / d)) * 0.85 : 0;
      lp = Math.max(900, 20000 * Math.exp(-d / 35));
      delay = d / SPEED_OF_SOUND;
      verb *= 1 + Math.min(2, d / 30);
    }
    if (gain < 0.004) return null;
    if (this.busy(dur + delay, important)) return null;
    const g = ctx.createGain(); g.gain.value = gain;
    let node = g;
    if (pan) { const p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p); node = p; }
    if (lp < 19000) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; node.connect(f); node = f; }
    node.connect(this.sfx);
    if (verb > 0) { const s = ctx.createGain(); s.gain.value = verb; node.connect(s).connect(this.verb); }
    return { node: g, t0: ctx.currentTime + delay + 0.005 };
  }

  // filtered noise burst
  noise(dest, t0, { type = 'bandpass', f = 1000, f1 = null, q = 1, a = 0.002, d = 0.1, g = 1, buf = null }) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf || this.white;
    const off = Math.random() * (src.buffer.duration - d - a - 0.05);
    const flt = ctx.createBiquadFilter(); flt.type = type; flt.frequency.setValueAtTime(f, t0); flt.Q.value = q;
    if (f1) flt.frequency.exponentialRampToValueAtTime(f1, t0 + a + d);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(g, t0 + a);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d);
    src.connect(flt).connect(env).connect(dest);
    src.start(t0, Math.max(0, off), a + d + 0.05);
  }

  // oscillator with pitch glide
  tone(dest, t0, { type = 'sine', f = 440, f1 = null, a = 0.002, d = 0.1, g = 1 }) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f, t0);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t0 + a + d);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(g, t0 + a);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d);
    o.connect(env).connect(dest);
    o.start(t0); o.stop(t0 + a + d + 0.05);
  }

  // ---------------- weapons ----------------
  shot(weaponId, pos, own) {
    const W = GUNS[weaponId] || GUNS.rifle;
    const o = this.out(own ? null : pos, (own ? 0.5 : 0.9) * W.vol, { range: 160, dur: W.tail, important: own, verb: 0.3 });
    if (!o) return;
    const { node, t0 } = o, j = 0.94 + Math.random() * 0.12;
    this.noise(node, t0, { type: 'bandpass', f: W.crack * j, q: 0.8, d: W.crackDur, g: 1.1 });
    this.noise(node, t0, { type: 'lowpass', f: W.body * j, f1: W.body * 0.4, q: 0.7, d: W.bodyDur, g: 0.9 });
    this.tone(node, t0, { f: W.th0 * j, f1: W.th1, d: W.thDur, g: 0.9 });
    this.noise(node, t0 + 0.02, { type: 'lowpass', f: 600, f1: 200, a: 0.02, d: W.tail, g: 0.22 });
    if (own) this.tone(node, t0, { type: 'square', f: 3200, d: 0.012, g: 0.05 }); // mechanism
    // manual action after the shot: pump (shotgun) or bolt (sniper rifle)
    if (W.cycle) {
      const c0 = t0 + (W.cycle === 'pump' ? 0.32 : 0.5), gap = W.cycle === 'pump' ? 0.16 : 0.3;
      this.noise(node, c0, { type: 'bandpass', f: W.cycle === 'pump' ? 1200 : 2000, q: 1.5, a: 0.01, d: 0.07, g: 0.45 });
      this.tone(node, c0, { type: 'triangle', f: 600, d: 0.04, g: 0.25 });
      this.noise(node, c0 + gap, { type: 'bandpass', f: W.cycle === 'pump' ? 1500 : 2400, q: 1.5, a: 0.01, d: 0.06, g: 0.45 });
      this.tone(node, c0 + gap, { type: 'triangle', f: 900, d: 0.035, g: 0.3 });
    }
  }

  dryFire() {
    const o = this.out(null, 0.4, { dur: 0.05, important: true, verb: 0 });
    if (o) this.tone(o.node, o.t0, { type: 'square', f: 1400, d: 0.02, g: 0.3 });
  }

  reload(reloadTime) {
    const o = this.out(null, 0.5, { dur: reloadTime, important: true, verb: 0.05 });
    if (!o) return;
    const { node, t0 } = o;
    const click = (t, f) => { this.noise(node, t, { type: 'highpass', f: 2500, d: 0.025, g: 0.6 }); this.tone(node, t, { type: 'triangle', f, d: 0.035, g: 0.35 }); };
    click(t0 + 0.12, 1100);                                                                   // magazine release
    this.noise(node, t0 + 0.28, { type: 'bandpass', f: 1400, q: 1.5, a: 0.02, d: 0.12, g: 0.35 }); // magazine slides out
    this.noise(node, t0 + reloadTime * 0.6, { type: 'bandpass', f: 1700, q: 1.5, a: 0.02, d: 0.08, g: 0.3 });
    click(t0 + reloadTime * 0.6 + 0.1, 900); click(t0 + reloadTime * 0.6 + 0.14, 1600);       // new magazine seated
    this.noise(node, t0 + reloadTime - 0.22, { type: 'bandpass', f: 2200, q: 1, d: 0.06, g: 0.5 }); // bolt back
    click(t0 + reloadTime - 0.1, 700);                                                         // bolt forward
  }

  impact(kind, pos) {
    if (!this.ready) return;
    const now = this.ctx.currentTime;
    if (now - this.lastImpact < 0.025) return;
    this.lastImpact = now;
    const o = this.out(pos, kind === 'metal' ? 0.5 : 0.4, { range: 45, dur: 0.3, verb: 0.15 });
    if (!o) return;
    const { node, t0 } = o, j = 0.85 + Math.random() * 0.3;
    switch (kind) {
      case 'metal':
        this.tone(node, t0, { type: 'triangle', f: 1900 * j, d: 0.25, g: 0.35 });
        this.tone(node, t0, { f: 2950 * j, d: 0.18, g: 0.2 });
        this.noise(node, t0, { type: 'highpass', f: 4000, d: 0.03, g: 0.5 });
        if (Math.random() < 0.3) this.tone(node, t0 + 0.02, { f: 3800, f1: 1600, d: 0.3, g: 0.12 }); // ricochet
        break;
      case 'wood':
        this.noise(node, t0, { type: 'bandpass', f: 900 * j, q: 3, d: 0.07, g: 0.9 });
        this.tone(node, t0, { f: 240 * j, f1: 170, d: 0.07, g: 0.5 });
        break;
      case 'stone':
        this.noise(node, t0, { type: 'bandpass', f: 2600 * j, q: 1.2, d: 0.05, g: 0.7 });
        this.tone(node, t0, { type: 'triangle', f: 3300 * j, d: 0.03, g: 0.15 });
        break;
      case 'flesh':
        this.noise(node, t0, { type: 'lowpass', f: 700, d: 0.07, g: 0.7 });
        break;
      default:
        this.noise(node, t0, { type: 'lowpass', f: 1300 * j, d: 0.08, g: 0.6 });
    }
  }

  hitMarker(head, kill) {
    const o = this.out(null, 0.35, { dur: 0.3, important: true, verb: 0 });
    if (!o) return;
    const { node, t0 } = o;
    if (kill) { this.tone(node, t0, { f: 320, f1: 160, d: 0.18, g: 0.8 }); this.tone(node, t0, { type: 'triangle', f: 1250, d: 0.12, g: 0.4 }); }
    else if (head) { this.tone(node, t0, { type: 'triangle', f: 2300, d: 0.08, g: 0.45 }); this.tone(node, t0 + 0.05, { type: 'triangle', f: 3100, d: 0.1, g: 0.35 }); }
    else this.tone(node, t0, { type: 'square', f: 1650, d: 0.03, g: 0.2 });
  }

  hurt(amount) {
    const o = this.out(null, Math.min(0.8, 0.25 + amount / 60), { dur: 0.3, important: true, verb: 0 });
    if (!o) return;
    this.noise(o.node, o.t0, { type: 'lowpass', f: 500, d: 0.18, g: 0.8 });
    this.tone(o.node, o.t0, { f: 95, f1: 50, d: 0.22, g: 0.9 });
  }

  // ---------------- movement ----------------
  step(surface, pos, { sprint = false, crouch = false, own = false } = {}) {
    const vol = (own ? 0.22 : 0.4) * (sprint ? 1.3 : 1) * (crouch ? 0.45 : 1);
    const o = this.out(own ? null : pos, vol, { range: 28, dur: 0.2, verb: 0.05 });
    if (!o) return;
    const { node, t0 } = o, j = 0.85 + Math.random() * 0.3;
    switch (surface) {
      case 'snow':
        for (let k = 0; k < 3; k++) this.noise(node, t0 + k * 0.025, { type: 'bandpass', f: 2600 * j, q: 0.9, d: 0.05, g: 0.5 });
        this.noise(node, t0, { type: 'lowpass', f: 500, d: 0.1, g: 0.6 });
        break;
      case 'sand':
        this.noise(node, t0, { type: 'bandpass', f: 1800 * j, q: 0.5, a: 0.02, d: 0.12, g: 0.4 });
        this.noise(node, t0, { type: 'lowpass', f: 380, d: 0.08, g: 0.6 });
        break;
      case 'water':
        this.noise(node, t0, { type: 'bandpass', f: 900 * j, f1: 2400, q: 1.2, a: 0.01, d: 0.22, g: 0.9 });
        break;
      case 'ice':
        this.noise(node, t0, { type: 'highpass', f: 3000, d: 0.03, g: 0.4 });
        this.tone(node, t0, { type: 'triangle', f: 160 * j, d: 0.05, g: 0.4 });
        break;
      default:
        this.noise(node, t0, { type: 'bandpass', f: 750 * j, q: 0.8, d: 0.07, g: 0.7 });
        this.noise(node, t0 + 0.02, { type: 'highpass', f: 3500, d: 0.04, g: 0.15 });
    }
  }

  jump() {
    const o = this.out(null, 0.18, { dur: 0.2, verb: 0 });
    if (o) this.noise(o.node, o.t0, { type: 'bandpass', f: 600, f1: 1400, q: 0.7, a: 0.04, d: 0.12, g: 0.6 });
  }

  land(speed, surface) {
    const o = this.out(null, Math.min(0.7, 0.15 + speed * 0.06), { dur: 0.25, verb: 0 });
    if (!o) return;
    this.tone(o.node, o.t0, { f: 110, f1: 45, d: 0.15, g: 0.9 });
    this.step(surface, null, { own: true, sprint: true });
  }

  // ---------------- explosives ----------------
  throw() {
    const o = this.out(null, 0.25, { dur: 0.3, verb: 0 });
    if (o) this.noise(o.node, o.t0, { type: 'bandpass', f: 400, f1: 1600, q: 1, a: 0.05, d: 0.2, g: 0.8 });
  }

  bounce(pos, v) {
    const o = this.out(pos, Math.min(0.5, v / 14), { range: 30, dur: 0.1, verb: 0.1 });
    if (o) { this.tone(o.node, o.t0, { type: 'triangle', f: 1900 + Math.random() * 600, d: 0.05, g: 0.5 }); this.noise(o.node, o.t0, { type: 'lowpass', f: 900, d: 0.04, g: 0.5 }); }
  }

  explosion(pos, big) {
    const o = this.out(pos, big ? 1.6 : 1.3, { range: 220, dur: 2.2, important: true, verb: 0.5 });
    if (!o) return;
    const { node, t0 } = o;
    this.noise(node, t0, { type: 'highpass', f: 1500, d: 0.06, g: 1 });                               // crack
    this.noise(node, t0, { type: 'lowpass', f: 2200, f1: 160, q: 0.8, a: 0.005, d: big ? 1.9 : 1.3, g: 1.2 }); // blast + rumble
    this.tone(node, t0, { f: 75, f1: 26, a: 0.005, d: big ? 0.9 : 0.6, g: 1.2 });                     // sub thump
    this.noise(node, t0 + 0.05, { type: 'lowpass', f: 300, a: 0.1, d: big ? 2.2 : 1.6, g: 0.5, buf: this.brown });
    for (let k = 0; k < (big ? 9 : 5); k++) {                                                         // falling debris
      const t = t0 + 0.35 + Math.random() * 0.9;
      this.noise(node, t, { type: 'bandpass', f: 1500 + Math.random() * 2500, q: 3, d: 0.03, g: 0.25 });
    }
  }

  // the nuke: a deep, long roar that arrives late from far away (speed of sound)
  nuke(pos) {
    const o = this.out(pos, 2.2, { range: 600, dur: 7, important: true, verb: 0.8 });
    if (!o) return;
    const { node, t0 } = o;
    this.noise(node, t0, { type: 'highpass', f: 900, d: 0.12, g: 1 });                                  // crack
    this.tone(node, t0, { f: 55, f1: 16, a: 0.01, d: 2.6, g: 1.6 });                                    // sub thump
    this.noise(node, t0, { type: 'lowpass', f: 1800, f1: 90, q: 0.7, a: 0.01, d: 3.2, g: 1.4 });         // blast
    this.noise(node, t0 + 0.2, { type: 'lowpass', f: 220, f1: 60, a: 0.5, d: 6, g: 1.1, buf: this.brown }); // long rumble
    for (let k = 0; k < 14; k++) {                                                                      // crackling and debris
      const t = t0 + 0.4 + Math.random() * 3;
      this.noise(node, t, { type: 'bandpass', f: 300 + Math.random() * 1600, q: 2, d: 0.05 + Math.random() * 0.1, g: 0.3 });
    }
  }

  // armed nuke: a short electronic beep
  nukeBeep(pos) {
    const o = this.out(pos, 0.5, { range: 45, dur: 0.12, important: true, verb: 0.1 });
    if (o) this.tone(o.node, o.t0, { type: 'square', f: 1760, a: 0.003, d: 0.07, g: 0.35 });
  }

  // Geiger counter click (louder deeper inside the radiation)
  geiger(level) {
    const o = this.out(null, 0.12 + level * 0.2, { dur: 0.03, verb: 0 });
    if (o) this.noise(o.node, o.t0, { type: 'highpass', f: 2500 + Math.random() * 2000, a: 0.0005, d: 0.008, g: 1 });
  }

  nukeReady() {
    const o = this.out(null, 0.4, { dur: 1, important: true, verb: 0.3 });
    if (o) [440, 554, 659, 880].forEach((f, k) => this.tone(o.node, o.t0 + k * 0.1, { type: 'sawtooth', f, a: 0.01, d: 0.35, g: 0.25 }));
  }

  boxBreak(kind, pos) {
    const o = this.out(pos, 0.9, { range: 70, dur: 0.9, important: true, verb: 0.3 });
    if (!o) return;
    const { node, t0 } = o;
    if (kind === 'metal') {
      for (const [f, d] of [[420, 0.8], [1130, 0.6], [1870, 0.45], [2650, 0.35]]) this.tone(node, t0, { type: 'triangle', f: f * (0.95 + Math.random() * 0.1), d, g: 0.3 });
      this.noise(node, t0, { type: 'bandpass', f: 2500, q: 0.8, d: 0.3, g: 0.6 });
      for (let k = 0; k < 4; k++) this.tone(node, t0 + 0.25 + Math.random() * 0.5, { type: 'triangle', f: 1200 + Math.random() * 1500, d: 0.15, g: 0.15 });
    } else {
      this.noise(node, t0, { type: 'lowpass', f: 900, d: 0.18, g: 1 });
      this.tone(node, t0, { f: 160, f1: 70, d: 0.2, g: 0.8 });
      for (let k = 0; k < 7; k++) {                                                                // splintering planks
        const t = t0 + Math.random() * 0.3;
        this.noise(node, t, { type: 'bandpass', f: 700 + Math.random() * 1600, q: 4, d: 0.04 + Math.random() * 0.06, g: 0.7 });
      }
      for (let k = 0; k < 4; k++) this.tone(node, t0 + 0.3 + Math.random() * 0.6, { f: 300 + Math.random() * 200, f1: 200, d: 0.06, g: 0.25 }); // pieces landing
    }
  }

  pickupSpawn(pos) {
    const o = this.out(pos, 0.3, { range: 40, dur: 0.6, verb: 0.2 });
    if (o) [880, 1175].forEach((f, k) => this.tone(o.node, o.t0 + k * 0.09, { f, d: 0.3, g: 0.3 }));
  }

  pickup() {
    const o = this.out(null, 0.35, { dur: 0.7, important: true, verb: 0.2 });
    if (o) [660, 880, 1320].forEach((f, k) => this.tone(o.node, o.t0 + k * 0.07, { type: 'triangle', f, d: 0.35, g: 0.45 }));
  }

  // ---------------- match ----------------
  zone(ours) {
    const o = this.out(null, 0.35, { dur: 0.8, important: true, verb: 0.2 });
    if (!o) return;
    const notes = ours ? [523, 659, 784] : [523, 415, 330];
    notes.forEach((f, k) => this.tone(o.node, o.t0 + k * 0.11, { type: 'triangle', f, d: 0.3, g: 0.4 }));
  }

  matchEnd(result) {
    const o = this.out(null, 0.45, { dur: 2, important: true, verb: 0.4 });
    if (!o) return;
    const notes = result === 'win' ? [392, 523, 659, 784, 1047] : result === 'draw' ? [440, 440, 523] : [392, 349, 311, 262];
    notes.forEach((f, k) => this.tone(o.node, o.t0 + k * 0.14, { type: 'triangle', f, a: 0.01, d: 0.45, g: 0.5 }));
  }

  // ---------------- ambience ----------------
  setAmbience(kind) {
    this.ambienceKind = kind;
    if (!this.ctx) return;
    const ctx = this.ctx, now = ctx.currentTime;
    if (this.ambience) {
      const old = this.ambience;
      old.gain.gain.setTargetAtTime(0.0001, now, 0.4);
      setTimeout(() => { old.src.stop(); old.gain.disconnect(); }, 2000);
    }
    const P = {
      meadow: { f: 380, q: 0.6, g: 0.16 },
      desert: { f: 520, q: 1.8, g: 0.24 },
      winter: { f: 900, q: 0.9, g: 0.2 },
    }[kind] || { f: 400, q: 0.6, g: 0.15 };
    const src = ctx.createBufferSource(); src.buffer = this.brown; src.loop = true;
    const flt = ctx.createBiquadFilter(); flt.type = 'bandpass'; flt.frequency.value = P.f; flt.Q.value = P.q;
    const gain = ctx.createGain(); gain.gain.value = 0.0001;
    gain.gain.setTargetAtTime(P.g, now, 1);
    src.connect(flt).connect(gain).connect(this.amb);
    src.start();
    this.ambience = { src, flt, gain, P, kind, t: 0 };
  }

  update(dt) {
    if (!this.ready || !this.ambience) return;
    const a = this.ambience, now = this.ctx.currentTime;
    a.t += dt;
    // gusts: slow, irregular changes of loudness and pitch
    const gust = 0.6 + 0.4 * Math.sin(a.t * 0.23) * Math.sin(a.t * 0.71 + 1.3);
    a.gain.gain.setTargetAtTime(a.P.g * (0.5 + gust * 0.8), now, 0.5);
    a.flt.frequency.setTargetAtTime(a.P.f * (0.75 + gust * 0.6), now, 0.6);
    if (a.kind === 'meadow') {
      this.birdT -= dt;
      if (this.birdT <= 0) {
        this.birdT = 3 + Math.random() * 7;
        const ang = Math.random() * Math.PI * 2, d = 20 + Math.random() * 40;
        const o = this.out({ x: this.lx + Math.cos(ang) * d, y: this.ly + 6, z: this.lz + Math.sin(ang) * d }, 0.5, { dur: 1, verb: 0.3 });
        if (o) {
          const base = 2600 + Math.random() * 1400, n = 2 + Math.floor(Math.random() * 4);
          for (let k = 0; k < n; k++) this.tone(o.node, o.t0 + k * 0.13, { f: base * (1 + (k % 2) * 0.15), f1: base * 1.35, a: 0.01, d: 0.07, g: 0.3 });
        }
      }
    }
  }
}
