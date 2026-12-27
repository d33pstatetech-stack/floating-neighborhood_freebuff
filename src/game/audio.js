export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.ready = false;
    this.lastPlayed = {};
    this.noiseBuffer = null;
    this.musicMode = "off";
    this.musicTimer = null;
    this.musicGain = null;
    this.musicStep = 0;
    this.nextNoteTime = 0;
    this.MUSIC_STEP = 60 / 84 / 2; // eighth notes at 84 bpm
  }

  init() {
    if (this.ready) {
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.62;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 20;
      comp.ratio.value = 5;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
      this.ready = true;
      this.noiseBuffer = this.makeNoise(3.5, "brown");
      this.startAmbience();
      this.startMusic();
    } catch (e) {
      console.warn("Audio unavailable", e);
    }
  }

  makeNoise(seconds, type = "white") {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    if (type === "brown") {
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.4;
      }
    } else {
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  startAmbience() {
    const ctx = this.ctx;
    // high wind
    const wind = ctx.createBufferSource();
    wind.buffer = this.noiseBuffer;
    wind.loop = true;
    const wf = ctx.createBiquadFilter();
    wf.type = "bandpass";
    wf.frequency.value = 420;
    wf.Q.value = 0.7;
    const wg = ctx.createGain();
    wg.gain.value = 0.085;
    wind.connect(wf).connect(wg).connect(this.master);
    wind.start();
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 170;
    lfo.connect(lfoGain).connect(wf.frequency);
    lfo.start();
    // engine drone: two low voices beating slowly
    const eg = ctx.createGain();
    eg.gain.value = 0.11;
    const ef = ctx.createBiquadFilter();
    ef.type = "lowpass";
    ef.frequency.value = 190;
    for (const [freq, gain, type] of [
      [49, 0.5, "sawtooth"],
      [73.5, 0.22, "triangle"],
      [98.4, 0.16, "sawtooth"],
    ]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(ef);
      o.start();
    }
    ef.connect(eg).connect(this.master);
    // subtle flutter
    const fl = ctx.createOscillator();
    fl.frequency.value = 5.2;
    const flg = ctx.createGain();
    flg.gain.value = 0.025;
    fl.connect(flg).connect(eg.gain);
    fl.start();

    // sparse, distant boiler ticks
    this.tickTimer = setInterval(() => {
      if (!this.ctx || this.muted) return;
      if (Math.random() < 0.55) this.tick(0.018 + Math.random() * 0.015);
    }, 2300);
  }

  /* ---------- music: a small synth score that follows the fight ---------- */

  startMusic() {
    if (this.musicGain || !this.ctx) return;
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.5;
    this.musicGain.connect(this.master);
    this.nextNoteTime = this.ctx.currentTime + 0.2;
    this.musicStep = 0;
    this.musicTimer = setInterval(() => this.scheduleMusic(), 90);
    this.musicMode = "quiet";
  }

  setMusicMode(mode) {
    if (this.musicMode === mode) return;
    this.musicMode = mode;
  }

  scheduleMusic() {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain) return;
    if (ctx.state !== "running") {
      this.nextNoteTime = ctx.currentTime + 0.15;
      return;
    }
    if (this.nextNoteTime < ctx.currentTime - 0.5) this.nextNoteTime = ctx.currentTime + 0.08;
    while (this.nextNoteTime < ctx.currentTime + 0.28) {
      this.musicStepAt(this.musicStep, this.nextNoteTime, this.MUSIC_STEP);
      this.musicStep = (this.musicStep + 1) % 64;
      this.nextNoteTime += this.MUSIC_STEP;
    }
  }

  // one sustained synth voice
  musicVoice(freq, t0, dur, type, peak) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 760;
    f.Q.value = 0.5;
    const g = ctx.createGain();
    const a = Math.min(0.4, dur * 0.3);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(f).connect(g).connect(this.musicGain);
    o.start(t0);
    o.stop(t0 + dur + 0.06);
  }

  // one short drum or rattle hit
  musicHit(t0, freq, peak, dur = 0.16, type = "bandpass") {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.musicGain);
    src.start(t0, Math.random() * 2.0, dur + 0.05);
  }

  musicStepAt(step, t0, sd) {
    if (!this.ctx || !this.musicGain) return;
    const mode = this.musicMode;
    if (mode === "off") return;
    try {
      const CHORDS = [
        [50, 53, 57], // D minor
        [46, 50, 53], // B flat
        [53, 57, 60], // F major
        [48, 52, 55], // C major
      ];
      const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
      const bar = Math.floor(step / 16) % 4;
      const s = step % 16;
      const chord = CHORDS[bar];
      const root = chord[0];
      const padPeak = mode === "quiet" ? 0.012 : 0.017;
      // pad chord at the top of each bar, its fifth halfway through
      if (s === 0) {
        for (const n of chord) this.musicVoice(mtof(n), t0, sd * 15.5, "triangle", padPeak);
        this.musicVoice(mtof(root - 12), t0, sd * 15.5, "sine", padPeak * 1.3);
      }
      if (s === 8 && mode !== "quiet") {
        this.musicVoice(mtof(chord[2] + 12), t0, sd * 7, "triangle", padPeak * 0.6);
      }
      if (mode === "quiet") return;
      // soft pulse while cruising and fighting
      if (s === 0 || s === 8) this.musicVoice(mtof(root - 12), t0, sd * 3.6, "triangle", 0.032);
      if (mode === "cruise") {
        if (s % 4 === 2) this.musicVoice(mtof(chord[1] + 12), t0, sd * 1.7, "triangle", 0.011);
        return;
      }
      // combat: low drum on the beat, bass warp on the off-beat
      if (s % 4 === 0) {
        this.musicVoice(mtof(root - 24), t0, 0.24, "sine", mode === "clash" ? 0.095 : 0.075);
        this.musicHit(t0, 180, mode === "clash" ? 0.05 : 0.035, 0.12, "lowpass");
      }
      if (mode === "combat") {
        if (s === 6) this.musicHit(t0, 1400, 0.018, 0.07);
        if (s === 14) this.musicHit(t0, 1400, 0.016, 0.07);
        return;
      }
      // clash (boarding or deck defense): snare rattle, extra drum, and horn stabs every other bar
      if (s % 2 === 1) this.musicHit(t0, 1900, 0.022, 0.06);
      if (s === 4 || s === 12) this.musicVoice(mtof(root - 17), t0, 0.18, "sine", 0.06);
      if (bar % 2 === 0 && (s === 0 || s === 10)) {
        const horn = chord[0] + 12;
        this.musicVoice(mtof(horn), t0, sd * 4.2, "sawtooth", 0.024);
        this.musicVoice(mtof(horn + 7), t0, sd * 4.2, "sawtooth", 0.017);
      }
    } catch (e) {
      // a failed music step must never stop the game
    }
  }

  setMuted(m) {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.cancelScheduledValues(this.ctx.currentTime);
      this.master.gain.linearRampToValueAtTime(m ? 0 : 0.62, this.ctx.currentTime + 0.15);
    }
  }

  throttle(key, ms = 45) {
    const now = performance.now();
    if (now - (this.lastPlayed[key] || 0) < ms) return false;
    this.lastPlayed[key] = now;
    return true;
  }

  env(gainNode, t0, a, d, peak = 1) {
    gainNode.gain.cancelScheduledValues(t0);
    gainNode.gain.setValueAtTime(0.0001, t0);
    gainNode.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + a);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d);
  }

  noise(duration, filterType, freq, gain, q = 1, sweepTo = null, delay = 0) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freq, t0);
    f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t0 + duration);
    const g = ctx.createGain();
    this.env(g, t0, 0.006, duration, gain);
    src.connect(f).connect(g).connect(this.master);
    src.start(t0, Math.random() * 2.2, duration + 0.08);
  }

  tone(freq, duration, type = "sine", gain = 0.2, delay = 0, freqEnd = null) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t0 + duration);
    const g = ctx.createGain();
    this.env(g, t0, 0.008, duration, gain);
    o.connect(g).connect(this.master);
    o.start(t0);
    o.stop(t0 + duration + 0.05);
  }

  tick(vol = 0.02) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = 320 + Math.random() * 240;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.08);
    o.connect(g).connect(this.master);
    o.start(t0);
    o.stop(t0 + 0.1);
  }

  ui() {
    if (!this.throttle("ui", 35)) return;
    this.tone(620, 0.06, "triangle", 0.07, 0, 480);
    this.noise(0.04, "highpass", 2400, 0.025);
  }

  deny() {
    if (!this.throttle("deny", 180)) return;
    this.tone(190, 0.13, "square", 0.06, 0, 140);
    this.tone(140, 0.16, "square", 0.05, 0.09, 110);
  }

  cannon(vol = 1) {
    if (!this.throttle("cannon", 60)) return;
    this.noise(0.42, "lowpass", 680, 0.62 * vol, 0.7, 110);
    this.tone(82, 0.4, "sine", 0.48 * vol, 0, 36);
    this.noise(0.09, "highpass", 1800, 0.16 * vol);
  }

  enemyCannon() {
    if (!this.throttle("ecannon", 80)) return;
    this.noise(0.38, "lowpass", 520, 0.38, 0.7, 100);
    this.tone(68, 0.36, "sine", 0.3, 0, 32);
  }

  hit(heavy = 0.6) {
    if (!this.throttle("hit", 50)) return;
    this.noise(0.3, "bandpass", 300, 0.42 * heavy, 0.8, 130);
    this.tone(110, 0.22, "sine", 0.28 * heavy, 0, 50);
    this.noise(0.12, "highpass", 1300, 0.12 * heavy);
  }

  explosion(size = 1) {
    if (!this.throttle("explosion", 70)) return;
    this.noise(0.75 * size, "lowpass", 480, 0.6 * size, 0.6, 70);
    this.tone(56, 0.65 * size, "sine", 0.44 * size, 0, 24);
    this.noise(0.18, "highpass", 900, 0.15 * size, 0.8, null, 0.02);
  }

  launchBalloon() {
    this.noise(0.55, "bandpass", 480, 0.2, 1.4, 1900);
    this.tone(240, 0.24, "sawtooth", 0.055, 0, 390);
  }

  launchZeppelin() {
    this.launchBalloon();
    this.tone(72, 0.7, "sawtooth", 0.11, 0.04, 58);
    this.noise(0.8, "lowpass", 260, 0.24, 0.7, 90);
  }

  grapple() {
    this.noise(0.32, "bandpass", 1400, 0.22, 2.2, 480);
    this.tone(320, 0.26, "triangle", 0.13, 0.03, 120);
    this.tone(74, 0.3, "sine", 0.22, 0.12, 44);
  }

  ratchet() {
    if (!this.throttle("ratchet", 420)) return;
    this.tone(190, 0.04, "square", 0.04, 0, 140);
    this.noise(0.05, "bandpass", 1600, 0.05, 2);
  }

  grape() {
    if (!this.throttle("grape", 70)) return;
    this.noise(0.22, "bandpass", 880, 0.38, 0.9, 240);
    this.tone(140, 0.2, "triangle", 0.18, 0, 70);
    this.noise(0.12, "highpass", 2000, 0.1);
  }

  groundFlak() {
    if (!this.throttle("flak", 110)) return;
    this.noise(0.3, "bandpass", 540, 0.24, 0.9, 170);
    this.tone(96, 0.28, "sine", 0.22, 0, 48);
  }

  alarm() {
    if (!this.throttle("alarm", 900)) return;
    this.tone(440, 0.18, "square", 0.045, 0, 392);
    this.tone(392, 0.22, "square", 0.04, 0.2, 330);
  }

  repair() {
    this.tone(260, 0.09, "triangle", 0.1, 0, 340);
    this.tone(360, 0.1, "triangle", 0.09, 0.08, 470);
    this.noise(0.22, "bandpass", 900, 0.1, 1.4);
  }

  victory() {
    const notes = [293.66, 369.99, 440, 587.33, 739.99];
    notes.forEach((f, i) => {
      this.tone(f, 0.5, "triangle", 0.13, i * 0.12);
      this.tone(f / 2, 0.6, "sine", 0.11, i * 0.12);
    });
    this.noise(1.3, "bandpass", 700, 0.08, 0.6, 1900, 0.1);
  }

  defeat() {
    const notes = [220, 185, 146.83, 110];
    notes.forEach((f, i) => {
      this.tone(f, 0.7, "sawtooth", 0.075, i * 0.22, f * 0.82);
      this.tone(f / 2, 0.8, "sine", 0.13, i * 0.22);
    });
    this.noise(1.5, "lowpass", 300, 0.22, 0.6, 90);
  }

  boardHorn() {
    this.tone(196, 0.5, "sawtooth", 0.1, 0, 220);
    this.tone(261.6, 0.5, "sawtooth", 0.07, 0.02, 293);
    this.noise(0.5, "bandpass", 620, 0.1, 1.2);
  }

  clang() {
    if (!this.throttle("clang", 100)) return;
    this.tone(330, 0.3, "triangle", 0.08, 0, 310);
    this.noise(0.18, "bandpass", 1800, 0.12, 2);
  }

  // warning call before a rival signature move
  telegraph(kind = "barrage") {
    if (!this.throttle("telegraph", 220)) return;
    const base = kind === "raiding" || kind === "raid" || kind === "cut" ? 311.1 : 261.6;
    this.tone(base, 0.2, "sawtooth", 0.06, 0, base * 0.84);
    this.tone(base * 1.5, 0.16, "square", 0.035, 0.14, base * 1.2);
    this.noise(0.22, "bandpass", 900, 0.05, 1.6, 500);
  }

  // swivel gun on the rival deck
  swivel() {
    if (!this.throttle("swivel", 80)) return;
    this.noise(0.24, "bandpass", 760, 0.3, 1.1, 240);
    this.tone(128, 0.2, "triangle", 0.16, 0, 66);
    this.noise(0.08, "highpass", 2100, 0.08);
  }

  // rival raiders loot the deck
  loot() {
    this.tone(196, 0.22, "square", 0.05, 0, 130);
    this.tone(146.8, 0.3, "square", 0.045, 0.14, 98);
    this.noise(0.3, "lowpass", 380, 0.16, 0.8, 120);
  }

  // deck cleared: two quick rising notes
  cheer() {
    this.tone(392, 0.16, "triangle", 0.08, 0, 440);
    this.tone(523.25, 0.24, "triangle", 0.085, 0.13);
    this.tone(659.25, 0.3, "sine", 0.05, 0.24);
  }
}
