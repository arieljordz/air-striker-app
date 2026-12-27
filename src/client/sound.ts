import type { PerspectiveCamera } from 'three';
import { clamp, clamp01 } from '../sim/math';
import { save, saved } from './saved';

const HEARING = 900;
const LOUDEST = 0.5;

interface Tone {
  from: number;
  to?: number;
  length: number;
  gain: number;
  type?: OscillatorType;
  delay?: number;
  pan?: number;
}

interface Burst {
  from: number;
  to: number;
  length: number;
  gain: number;
  type?: BiquadFilterType;
  pan?: number;
}

/** Every sound is made here in code. Browsers only allow sound after the first tap, click or key. */
export class Sound {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private noise!: AudioBuffer;
  private engine: { gain: GainNode; low: OscillatorNode; high: OscillatorNode; filter: BiquadFilterNode } | null = null;
  private muted = saved.muted;

  /** Call from a tap, click or key press. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
      return;
    }
    if (!('AudioContext' in window)) return;
    const ctx = new AudioContext();
    this.ctx = ctx;
    // Keeps many sounds at once from distorting
    const limiter = ctx.createDynamicsCompressor();
    limiter.connect(ctx.destination);
    this.out = ctx.createGain();
    this.out.gain.value = this.level;
    this.out.connect(limiter);

    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    this.startEngine(ctx);
  }

  private get level(): number {
    return this.muted ? 0 : LOUDEST * saved.volume;
  }

  /** Call after the volume changes. */
  adjust(): void {
    if (this.ctx) this.out.gain.setTargetAtTime(this.level, this.ctx.currentTime, 0.03);
  }

  get isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): void {
    this.muted = !this.muted;
    save({ muted: this.muted });
    this.adjust();
  }

  private startEngine(ctx: AudioContext): void {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 400;
    const low = ctx.createOscillator();
    low.type = 'sawtooth';
    const high = ctx.createOscillator();
    high.type = 'square';
    const highGain = ctx.createGain();
    highGain.gain.value = 0.25;
    low.connect(filter);
    high.connect(highGain).connect(filter);
    filter.connect(gain).connect(this.out);
    low.start();
    high.start();
    this.engine = { gain, low, high, filter };
  }

  /** The propeller drone follows speed. Pass null for silence. */
  setEngine(speed: number | null): void {
    if (!this.ctx || !this.engine) return;
    const { gain, low, high, filter } = this.engine;
    const t = this.ctx.currentTime;
    gain.gain.setTargetAtTime(speed === null ? 0 : 0.085, t, 0.12);
    if (speed === null) return;
    const pitch = 34 + speed * 0.42;
    low.frequency.setTargetAtTime(pitch, t, 0.08);
    high.frequency.setTargetAtTime(pitch * 2.02, t, 0.08);
    filter.frequency.setTargetAtTime(170 + speed * 3.4, t, 0.08);
  }

  private output(gain: number, pan: number, at: number, length: number): AudioNode {
    const ctx = this.ctx!;
    const level = ctx.createGain();
    level.gain.setValueAtTime(gain, at);
    level.gain.exponentialRampToValueAtTime(0.0001, at + length);
    if (pan && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      level.connect(panner).connect(this.out);
    } else {
      level.connect(this.out);
    }
    return level;
  }

  private tone({ from, to = from, length, gain, type = 'triangle', delay = 0, pan = 0 }: Tone): void {
    if (!this.ctx || this.muted) return;
    const at = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, at);
    o.frequency.exponentialRampToValueAtTime(to, at + length);
    o.connect(this.output(gain, pan, at, length));
    o.start(at);
    o.stop(at + length);
  }

  private burst({ from, to, length, gain, type = 'lowpass', pan = 0 }: Burst): void {
    if (!this.ctx || this.muted) return;
    const at = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + length);
    source.connect(filter).connect(this.output(gain, pan, at, length));
    source.start(at, Math.random() * 0.5);
    source.stop(at + length);
  }

  /** How loud something is from the camera, and on which side. Null when too far to hear. */
  private from(camera: PerspectiveCamera, x: number, y: number, z: number): { gain: number; pan: number } | null {
    const dx = x - camera.position.x;
    const dy = y - camera.position.y;
    const dz = z - camera.position.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance > HEARING) return null;
    const m = camera.matrixWorld.elements; // the first column points to the right of the screen
    const side = (dx * m[0]! + dy * m[1]! + dz * m[2]!) / Math.max(1, distance);
    return { gain: clamp01(1 - distance / HEARING) ** 2, pan: clamp(side, -1, 1) * 0.7 };
  }

  shot(mine: boolean, camera: PerspectiveCamera, x: number, y: number, z: number): void {
    if (mine) {
      this.burst({ from: 2600, to: 500, length: 0.075, gain: 0.3 });
      this.tone({ from: 210, to: 70, length: 0.06, gain: 0.22, type: 'square' });
      return;
    }
    const heard = this.from(camera, x, y, z);
    if (heard && heard.gain > 0.03) {
      this.burst({ from: 1500, to: 350, length: 0.07, gain: 0.26 * heard.gain, pan: heard.pan });
    }
  }

  explosion(camera: PerspectiveCamera, x: number, y: number, z: number): void {
    const heard = this.from(camera, x, y, z);
    if (!heard) return;
    const gain = 0.25 + heard.gain * 0.75;
    this.burst({ from: 1300, to: 50, length: 1.1, gain, pan: heard.pan });
    this.tone({ from: 95, to: 28, length: 0.7, gain: gain * 0.8, type: 'sine', pan: heard.pan });
  }

  hitConfirmed(): void {
    this.tone({ from: 1500, to: 1150, length: 0.05, gain: 0.16, type: 'square' });
  }

  damaged(): void {
    this.burst({ from: 700, to: 120, length: 0.16, gain: 0.5 });
    this.tone({ from: 150, to: 60, length: 0.14, gain: 0.35, type: 'square' });
  }

  elimination(): void {
    [660, 880, 1320].forEach((from, i) => this.tone({ from, length: 0.16, gain: 0.24, delay: i * 0.07 }));
  }

  assist(): void {
    [660, 880].forEach((from, i) => this.tone({ from, length: 0.13, gain: 0.18, delay: i * 0.07 }));
  }

  pickup(): void {
    [520, 780, 1040].forEach((from, i) => this.tone({ from, length: 0.14, gain: 0.2, type: 'sine', delay: i * 0.055 }));
  }

  count(last: boolean): void {
    this.tone({ from: last ? 1040 : 520, length: last ? 0.45 : 0.16, gain: 0.26 });
  }

  stormWarning(): void {
    for (let i = 0; i < 3; i++) {
      this.tone({ from: 330, to: 520, length: 0.34, gain: 0.2, type: 'sawtooth', delay: i * 0.4 });
    }
  }

  outside(): void {
    this.tone({ from: 440, length: 0.12, gain: 0.2, type: 'square' });
    this.tone({ from: 330, length: 0.16, gain: 0.2, type: 'square', delay: 0.14 });
  }

  victory(): void {
    [523, 659, 784, 1047, 784, 1047].forEach((from, i) =>
      this.tone({ from, length: i === 5 ? 0.8 : 0.2, gain: 0.26, delay: i * 0.13 }),
    );
  }

  defeat(): void {
    [440, 370, 294].forEach((from, i) => this.tone({ from, length: 0.3, gain: 0.22, delay: i * 0.18 }));
  }
}
