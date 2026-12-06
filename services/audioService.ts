/**
 * Dual-Mode Concert Audio Engine with Real-Time Web Audio AnalyserNode Reactivity:
 * 1. User Local Audio Mode: Plays user-imported audio file (e.g. 汪苏泷《因为了解》.mp3/.flac/.wav)
 *    with real-time FFT bass & shimmer telemetry driving the 3D concert stage lights & pink sea.
 * 2. Built-in A-Major Romantic Concert Ballad Mode: Procedural warm Rhodes electric piano +
 *    crystal celesta + soft string pad in A Major (~76 BPM lyrical mood honoring《因为了解》).
 */

export interface AudioMetrics {
  isPlaying: boolean; // True when music is actively playing
  energy: number;     // 0..1 overall energy
  bass: number;       // 0..1 low-end (35-240 Hz)
  mid: number;        // 0..1 vocals & melody (240-2100 Hz)
  high: number;       // 0..1 treble & celesta shimmer (2100-8800 Hz)
  bassOnset: number;  // 0..1 instantaneous low-end drum/bass transient
  midOnset: number;   // 0..1 instantaneous vocal/chord swell transient
  highOnset: number;  // 0..1 instantaneous high-note/cymbal transient
  chorus: number;     // 0..1 macro verse-to-chorus intensity
}

class ConcertAudioService {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;

  // Custom local audio track playback (e.g. 《因为了解》)
  private audioEl: HTMLAudioElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private customTrackUrl: string | null = null;
  private customTrackName: string | null = null;

  private enabled = false;
  private loopTimer: number | null = null;
  private stepIndex = 0;

  // Built-in piano ballad 3-band envelope & one-shot note impulses
  private synthBassPulse = 0;
  private synthMidPulse = 0;
  private synthHighPulse = 0;
  private pendingSynthBassOnset = 0;
  private pendingSynthMidOnset = 0;
  private pendingSynthHighOnset = 0;

  // Adaptive EMA baselines & previous-frame values for spectral flux onset detection
  private bassEma = 0.1;
  private midEma = 0.1;
  private highEma = 0.07;
  private chorusEma = 0.12;
  private prevBass = 0;
  private prevMid = 0;
  private prevHigh = 0;

  // Reusable zero-GC metrics snapshot returned every frame
  private readonly metrics: AudioMetrics = {
    isPlaying: false,
    energy: 0,
    bass: 0,
    mid: 0,
    high: 0,
    bassOnset: 0,
    midOnset: 0,
    highOnset: 0,
    chorus: 0,
  };

  // A Major bittersweet romantic ballad progression (A -> E/G# -> F#m7 -> C#m7 -> Dmaj7 -> A/C# -> Bm7 -> E7sus4)
  private readonly chords: Array<{ bass: number; notes: number[]; melody: number[] }> = [
    { bass: 220.0, notes: [277.18, 329.63, 440.0], melody: [554.37, 659.25, 880.0, 659.25] },   // A
    { bass: 207.65, notes: [246.94, 329.63, 415.3], melody: [659.25, 622.25, 493.88, 659.25] }, // E/G#
    { bass: 185.0, notes: [220.0, 277.18, 369.99], melody: [554.37, 493.88, 440.0, 554.37] },   // F#m7
    { bass: 138.59, notes: [246.94, 329.63, 415.3], melody: [493.88, 554.37, 659.25, 493.88] }, // C#m7
    { bass: 146.83, notes: [220.0, 277.18, 369.99], melody: [587.33, 554.37, 493.88, 440.0] },  // Dmaj7
    { bass: 138.59, notes: [220.0, 329.63, 440.0], melody: [440.0, 493.88, 554.37, 659.25] },   // A/C#
    { bass: 123.47, notes: [220.0, 293.66, 369.99], melody: [493.88, 554.37, 587.33, 554.37] }, // Bm7
    { bass: 164.81, notes: [220.0, 246.94, 329.63], melody: [493.88, 440.0, 415.3, 493.88] },   // E7sus4 -> E
  ];

  private resetAdaptiveDetector() {
    this.bassEma = 0.1;
    this.midEma = 0.1;
    this.highEma = 0.07;
    this.chorusEma = 0.12;
    this.prevBass = 0;
    this.prevMid = 0;
    this.prevHigh = 0;
    this.pendingSynthBassOnset = 0;
    this.pendingSynthMidOnset = 0;
    this.pendingSynthHighOnset = 0;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.0001;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.56;
      this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playWarmPianoTone(freq: number, volume: number, duration: number, delaySec = 0) {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || !this.enabled || this.customTrackUrl) return;

    const now = ctx.currentTime + delaySec;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, now);

    // Warm electric piano / bell body
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2.0, now);

    // Soft crystal shimmer overtone
    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 3.0, now);

    const env1 = ctx.createGain();
    env1.gain.setValueAtTime(0.0001, now);
    env1.gain.linearRampToValueAtTime(volume, now + 0.025);
    env1.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    const env2 = ctx.createGain();
    env2.gain.setValueAtTime(volume * 0.22, now);
    env2.gain.exponentialRampToValueAtTime(0.0001, now + duration * 0.45);

    const env3 = ctx.createGain();
    env3.gain.setValueAtTime(volume * 0.06, now);
    env3.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

    osc1.connect(env1);
    osc2.connect(env2);
    osc3.connect(env3);

    env1.connect(master);
    env2.connect(master);
    env3.connect(master);

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);

    osc1.stop(now + duration + 0.05);
    osc2.stop(now + duration + 0.05);
    osc3.stop(now + 0.36);
  }

  private playInteractiveBell(freq: number, volume = 0.055, duration = 1.6, delaySec = 0) {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || !this.enabled) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(volume, now + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(env);
    env.connect(master);
    osc.start(now);
    osc.stop(now + duration + 0.04);
  }

  /**
   * Loads a user-provided local audio file (e.g., 汪苏泷《因为了解》) into the Web Audio graph
   * with full AnalyserNode frequency reactivity.
   */
  public async loadLocalAudioFile(file: File): Promise<string> {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) {
      throw new Error('当前浏览器不支持音频引擎');
    }

    this.stopBuiltInLoop();

    if (this.customTrackUrl) {
      URL.revokeObjectURL(this.customTrackUrl);
      this.customTrackUrl = null;
    }

    const url = URL.createObjectURL(file);
    this.customTrackUrl = url;
    this.customTrackName = file.name.replace(/\.[^/.]+$/, '').trim() || '本地演唱会曲目';

    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.loop = true;
      this.audioEl.crossOrigin = 'anonymous';
      this.mediaSource = ctx.createMediaElementSource(this.audioEl);
      this.mediaSource.connect(this.masterGain);
    }

    this.audioEl.src = url;
    this.audioEl.currentTime = 0;

    this.resetAdaptiveDetector();
    this.enabled = true;
    const now = ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(Math.max(0.0001, this.masterGain.gain.value), now);
    this.masterGain.gain.linearRampToValueAtTime(0.85, now + 0.45);

    await this.audioEl.play();
    return this.customTrackName;
  }

  public clearLocalAudio() {
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.removeAttribute('src');
      this.audioEl.load();
    }
    if (this.customTrackUrl && this.customTrackUrl.startsWith('blob:')) {
      URL.revokeObjectURL(this.customTrackUrl);
    }
    this.customTrackUrl = null;
    this.customTrackName = null;
    this.resetAdaptiveDetector();
    if (this.enabled) {
      this.startBuiltInLoop();
    }
  }

  /**
   * Registers a bundled static track from public/music/ without requiring an immediate
   * AudioContext gesture; playback & AnalyserNode attach lazily on first user interaction.
   */
  public prepareBundledAudio(url: string, trackName: string) {
    this.customTrackUrl = url;
    this.customTrackName = trackName;
    if (this.audioEl) {
      this.audioEl.src = url;
      this.audioEl.currentTime = 0;
    }
  }

  public getTrackName(): string {
    return this.customTrackName || '罗曼城·A大调钢琴伴奏';
  }

  public hasCustomTrack(): boolean {
    return Boolean(this.customTrackUrl);
  }

  public setEnabled(next: boolean) {
    this.enabled = next;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(Math.max(0.0001, this.masterGain.gain.value), now);

    if (next) {
      this.resetAdaptiveDetector();
      this.masterGain.gain.linearRampToValueAtTime(this.customTrackUrl ? 0.85 : 0.55, now + 0.45);
      if (this.customTrackUrl) {
        if (!this.audioEl) {
          this.audioEl = new Audio();
          this.audioEl.loop = true;
          this.audioEl.crossOrigin = 'anonymous';
          this.mediaSource = ctx.createMediaElementSource(this.audioEl);
          this.mediaSource.connect(this.masterGain);
          this.audioEl.src = this.customTrackUrl;
        } else if (!this.audioEl.src) {
          this.audioEl.src = this.customTrackUrl;
        }
        this.audioEl.play().catch(() => {});
      } else {
        this.startBuiltInLoop();
      }
      this.playReformChime();
    } else {
      this.stopBuiltInLoop();
      this.resetAdaptiveDetector();
      this.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.3);
      if (this.audioEl) {
        window.setTimeout(() => {
          if (!this.enabled && this.audioEl) this.audioEl.pause();
        }, 310);
      }
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  private startBuiltInLoop() {
    this.stopBuiltInLoop();
    const tick = () => {
      if (!this.enabled || this.customTrackUrl) return;
      const chordIdx = Math.floor(this.stepIndex / 4) % this.chords.length;
      const beatInBar = this.stepIndex % 4;
      const chord = this.chords[chordIdx];

      // On downbeat, play warm bass + lush electric piano pad (triggers low-band Willow/Chrysanthemum)
      if (beatInBar === 0) {
        this.playWarmPianoTone(chord.bass, 0.11, 3.1, 0);
        chord.notes.forEach((n, idx) => {
          this.playWarmPianoTone(n, 0.055, 2.7, idx * 0.045);
        });
        this.synthBassPulse = 0.86;
        this.synthMidPulse = 0.58;
        this.pendingSynthBassOnset = 0.82;
      } else if (beatInBar === 2) {
        // Mid-bar lyrical swell (triggers mid-band Romantic Heart / Halo Crown)
        this.synthMidPulse = 0.74;
        this.pendingSynthMidOnset = 0.76;
      } else {
        this.synthMidPulse = Math.max(this.synthMidPulse, 0.44);
      }

      // Tender lyrical melody note (high notes trigger 5-Pointed Star + diagonal meteor)
      const melNote = chord.melody[beatInBar];
      this.playWarmPianoTone(melNote, 0.068, 2.1, 0.02);
      if (melNote >= 580 || beatInBar === 1 || beatInBar === 3) {
        const highStrength = melNote >= 620 ? 0.84 : 0.52;
        this.synthHighPulse = Math.max(this.synthHighPulse, highStrength);
        if (melNote >= 554 || beatInBar === 3) {
          this.pendingSynthHighOnset = Math.max(this.pendingSynthHighOnset, highStrength);
        }
      }

      this.stepIndex += 1;
      this.loopTimer = window.setTimeout(tick, 680);
    };
    this.loopTimer = window.setTimeout(tick, 220);
  }

  private stopBuiltInLoop() {
    if (this.loopTimer !== null) {
      window.clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
  }

  /**
   * Samples real-time 3-band FFT energies + adaptive spectral-flux onset spikes
   * for zero-GC 60fps 3D firework choreography & stage lighting.
   */
  public sampleMetrics(): AudioMetrics {
    const m = this.metrics;
    const isCustomPaused = Boolean(
      this.customTrackUrl && this.audioEl && (this.audioEl.paused || this.audioEl.ended)
    );

    if (!this.enabled || isCustomPaused) {
      this.synthBassPulse *= 0.88;
      this.synthMidPulse *= 0.88;
      this.synthHighPulse *= 0.88;
      this.pendingSynthBassOnset = 0;
      this.pendingSynthMidOnset = 0;
      this.pendingSynthHighOnset = 0;
      m.isPlaying = false;
      m.energy = 0;
      m.bass = 0;
      m.mid = 0;
      m.high = 0;
      m.bassOnset = 0;
      m.midOnset = 0;
      m.highOnset = 0;
      m.chorus = 0;
      return m;
    }

    let bass = 0;
    let mid = 0;
    let high = 0;
    let energy = 0;

    if (this.analyser && this.freqData) {
      this.analyser.getByteFrequencyData(this.freqData);
      const binCount = this.freqData.length;
      const sampleRate = this.ctx?.sampleRate || 48000;
      const binHz = sampleRate / this.analyser.fftSize;

      // Exact Hz-calibrated frequency ranges for 3-band choreography
      const bassStart = Math.max(1, Math.floor(35 / binHz));
      const bassEnd = Math.min(binCount - 1, Math.max(bassStart + 2, Math.round(240 / binHz)));
      const midStart = bassEnd + 1;
      const midEnd = Math.min(binCount - 1, Math.max(midStart + 6, Math.round(2100 / binHz)));
      const highStart = midEnd + 1;
      const highEnd = Math.min(binCount - 1, Math.max(highStart + 10, Math.round(8800 / binHz)));

      let bassSum = 0;
      for (let i = bassStart; i <= bassEnd; i++) bassSum += this.freqData[i];
      let midSum = 0;
      for (let i = midStart; i <= midEnd; i++) midSum += this.freqData[i];
      let highSum = 0;
      for (let i = highStart; i <= highEnd; i++) highSum += this.freqData[i];

      const bassCount = Math.max(1, bassEnd - bassStart + 1);
      const midCount = Math.max(1, midEnd - midStart + 1);
      const highCount = Math.max(1, highEnd - highStart + 1);

      // Compensate natural musical -3dB/octave rolloff so highs remain expressive
      bass = Math.min(1, bassSum / (bassCount * 195));
      mid = Math.min(1, midSum / (midCount * 148));
      high = Math.min(1, highSum / (highCount * 112));
      energy = Math.min(1, bass * 0.42 + mid * 0.38 + high * 0.28);
    }

    // For built-in gentle piano ballad, blend FFT with musical 3-band synth envelopes
    if (!this.customTrackUrl) {
      this.synthBassPulse *= 0.93;
      this.synthMidPulse *= 0.93;
      this.synthHighPulse *= 0.91;
      bass = Math.max(bass, this.synthBassPulse * 0.78);
      mid = Math.max(mid, this.synthMidPulse * 0.68);
      high = Math.max(high, this.synthHighPulse * 0.72);
      energy = Math.max(energy, bass * 0.4 + mid * 0.38 + high * 0.25);
    }

    // Adaptive spectral-flux onset detection per band (auto-calibrates to quiet ballads & loud choruses)
    const bassFlux = Math.max(0, bass - this.prevBass);
    const midFlux = Math.max(0, mid - this.prevMid);
    const highFlux = Math.max(0, high - this.prevHigh);

    const bassRatio = bass / Math.max(0.055, this.bassEma);
    const midRatio = mid / Math.max(0.055, this.midEma);
    const highRatio = high / Math.max(0.04, this.highEma);

    let bassOnset = 0;
    if (bass > 0.16 && bassRatio > 1.22 && bassFlux > 0.032) {
      bassOnset = Math.min(1, (bassRatio - 1.15) * 0.95 + bassFlux * 2.1);
    }

    let midOnset = 0;
    if (mid > 0.14 && midRatio > 1.2 && midFlux > 0.025) {
      midOnset = Math.min(1, (midRatio - 1.12) * 0.95 + midFlux * 2.3);
    }

    let highOnset = 0;
    if (high > 0.1 && highRatio > 1.24 && highFlux > 0.02) {
      highOnset = Math.min(1, (highRatio - 1.16) * 0.95 + highFlux * 2.5);
    }

    // Merge one-shot impulses from built-in piano progression so every chord & bell lands cleanly
    if (!this.customTrackUrl) {
      if (this.pendingSynthBassOnset > 0) {
        bassOnset = Math.max(bassOnset, this.pendingSynthBassOnset);
        this.pendingSynthBassOnset = 0;
      }
      if (this.pendingSynthMidOnset > 0) {
        midOnset = Math.max(midOnset, this.pendingSynthMidOnset);
        this.pendingSynthMidOnset = 0;
      }
      if (this.pendingSynthHighOnset > 0) {
        highOnset = Math.max(highOnset, this.pendingSynthHighOnset);
        this.pendingSynthHighOnset = 0;
      }
    }

    // Update rolling EMA baselines slowly so spikes stay prominent
    this.bassEma = this.bassEma * 0.955 + bass * 0.045;
    this.midEma = this.midEma * 0.955 + mid * 0.045;
    this.highEma = this.highEma * 0.955 + high * 0.045;
    this.chorusEma = this.chorusEma * 0.985 + energy * 0.015;

    this.prevBass = bass;
    this.prevMid = mid;
    this.prevHigh = high;

    const chorus = Math.min(1, Math.max(0, (this.chorusEma - 0.12) / 0.44));

    m.isPlaying = true;
    m.energy = energy;
    m.bass = bass;
    m.mid = mid;
    m.high = high;
    m.bassOnset = bassOnset;
    m.midOnset = midOnset;
    m.highOnset = highOnset;
    m.chorus = chorus;
    return m;
  }

  public playUnleashChime() {
    if (!this.enabled) return;
    this.ensureContext();
    const arp = [554.37, 659.25, 880.0, 1108.73, 1318.51];
    arp.forEach((f, i) => this.playInteractiveBell(f, 0.045, 1.4, i * 0.05));
  }

  public playReformChime() {
    if (!this.enabled) return;
    this.ensureContext();
    const chord = [1108.73, 880.0, 659.25, 554.37];
    chord.forEach((f, i) => this.playInteractiveBell(f, 0.04, 1.8, i * 0.065));
  }

  public playPhotoFocusChime() {
    if (!this.enabled) return;
    this.ensureContext();
    this.playInteractiveBell(1108.73, 0.045, 1.2, 0);
    this.playInteractiveBell(1661.22, 0.03, 1.4, 0.055);
  }

  public dispose() {
    this.stopBuiltInLoop();
    this.enabled = false;
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl = null;
    }
    if (this.customTrackUrl && this.customTrackUrl.startsWith('blob:')) {
      URL.revokeObjectURL(this.customTrackUrl);
    }
    this.customTrackUrl = null;
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
      this.analyser = null;
    }
  }
}

export const frozenAudioService = new ConcertAudioService();
