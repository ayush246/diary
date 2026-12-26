import { Injectable, signal } from '@angular/core';

const MUTE_KEY = 'diary.muted';

/** Pen and paper sounds, synthesised so that they follow the movement on screen exactly. */
@Injectable({ providedIn: 'root' })
export class DiarySound {
  readonly muted = signal(false);
  private audio?: AudioContext;
  private master?: GainNode;
  private noise?: AudioBuffer;
  private scratch?: { gain: GainNode; tone: BiquadFilterNode };

  constructor() {
    try {
      this.muted.set(globalThis.localStorage?.getItem(MUTE_KEY) === '1');
    } catch {
      // Storage is unavailable: start with sound on.
    }
  }

  /** Browsers only allow sound after the user has clicked or typed. */
  wake() {
    if (typeof AudioContext === 'undefined') return;
    if (!this.audio) this.build(new AudioContext());
    if (this.audio!.state === 'suspended') void this.audio!.resume();
  }

  toggle() {
    const muted = !this.muted();
    this.muted.set(muted);
    this.master?.gain.setTargetAtTime(muted ? 0 : 1, this.audio!.currentTime, 0.02);
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      // The choice then only lasts until the page is closed.
    }
  }

  private build(audio: AudioContext) {
    this.audio = audio;
    this.master = audio.createGain();
    this.master.gain.value = this.muted() ? 0 : 1;
    this.master.connect(audio.destination);
    this.noise = this.paperNoise(audio);

    const source = audio.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const gain = audio.createGain();
    gain.gain.value = 0;
    // The hiss of the nib, over the duller resonance of the pages underneath.
    const tone = audio.createBiquadFilter();
    tone.type = 'bandpass';
    tone.frequency.value = 3000;
    tone.Q.value = 0.8;
    const body = audio.createBiquadFilter();
    body.type = 'bandpass';
    body.frequency.value = 720;
    body.Q.value = 1.1;
    const bodyGain = audio.createGain();
    bodyGain.gain.value = 0.55;
    source.connect(tone).connect(gain);
    source.connect(body).connect(bodyGain).connect(gain);
    gain.connect(this.master);
    source.start();
    this.scratch = { gain, tone };
  }

  /** Noise with an uneven surface, like a nib catching on fibres. */
  private paperNoise(audio: AudioContext): AudioBuffer {
    const buffer = audio.createBuffer(1, audio.sampleRate * 3, audio.sampleRate);
    const data = buffer.getChannelData(0);
    const every = Math.round(audio.sampleRate / 260);
    let from = 0.5;
    let to = 0.5;
    for (let i = 0; i < data.length; i++) {
      const phase = i % every;
      if (phase === 0) {
        from = to;
        to = 0.25 + Math.random() ** 2 * 0.75;
      }
      data[i] = (Math.random() * 2 - 1) * (from + ((to - from) * phase) / every);
    }
    return buffer;
  }

  /** Follows the nib. Speed is in book units per second, 0 when it is off the paper. */
  scribble(speed: number) {
    if (!this.audio || !this.scratch) return;
    const now = this.audio.currentTime;
    const level = speed <= 0 ? 0 : 0.05 + Math.min(1, speed / 900) * 0.2;
    this.scratch.gain.gain.setTargetAtTime(level, now, speed > 0 ? 0.008 : 0.014);
    if (speed > 0) {
      this.scratch.tone.frequency.setTargetAtTime(2300 + Math.min(speed, 1200) * 1.9, now, 0.015);
    }
  }

  /** The nib landing on the paper. */
  tap() {
    this.burst({ type: 'lowpass', frequency: 900, level: 0.09, attack: 0.001, decay: 0.022 });
  }

  turnPage(seconds: number) {
    if (!this.audio || !this.noise || !this.master) return;
    const now = this.audio.currentTime;
    const source = this.audio.createBufferSource();
    source.buffer = this.noise;
    const filter = this.audio.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.6;
    filter.frequency.setValueAtTime(900, now);
    filter.frequency.exponentialRampToValueAtTime(3600, now + seconds * 0.45);
    filter.frequency.exponentialRampToValueAtTime(700, now + seconds);
    const gain = this.audio.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.16, now + seconds * 0.18);
    gain.gain.exponentialRampToValueAtTime(0.06, now + seconds * 0.5);
    gain.gain.exponentialRampToValueAtTime(0.2, now + seconds * 0.8);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds * 1.1);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(now, Math.random());
    source.stop(now + seconds * 1.15);
    // Crackle of the sheet flexing.
    for (let i = 0; i < 7; i++) {
      this.burst({
        type: 'highpass',
        frequency: 2200,
        level: 0.03 + Math.random() * 0.05,
        attack: 0.001,
        decay: 0.012 + Math.random() * 0.02,
        delay: seconds * (0.1 + Math.random() * 0.75),
      });
    }
    this.burst({
      type: 'lowpass',
      frequency: 420,
      level: 0.2,
      attack: 0.008,
      decay: 0.09,
      delay: seconds * 0.9,
    });
  }

  /** The clasp springing open or shut. */
  clasp() {
    const click = { type: 'bandpass' as const, attack: 0.001 };
    this.burst({ ...click, frequency: 2600, level: 0.35, decay: 0.03 });
    this.burst({ ...click, frequency: 1300, level: 0.4, decay: 0.05, delay: 0.07 });
  }

  turnCover(seconds: number) {
    this.burst({
      type: 'bandpass',
      frequency: 520,
      level: 0.1,
      attack: seconds * 0.4,
      decay: seconds * 0.5,
    });
    this.burst({
      type: 'lowpass',
      frequency: 190,
      level: 0.9,
      attack: 0.006,
      decay: 0.15,
      delay: seconds * 0.93,
    });
  }

  private burst(options: {
    type: BiquadFilterType;
    frequency: number;
    level: number;
    attack: number;
    decay: number;
    delay?: number;
  }) {
    if (!this.audio || !this.noise || !this.master) return;
    const start = this.audio.currentTime + (options.delay ?? 0);
    const end = start + options.attack + options.decay;
    const source = this.audio.createBufferSource();
    source.buffer = this.noise;
    const filter = this.audio.createBiquadFilter();
    filter.type = options.type;
    filter.frequency.value = options.frequency;
    const gain = this.audio.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(options.level, start + options.attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(start, Math.random() * 2);
    source.stop(end + 0.02);
  }
}
