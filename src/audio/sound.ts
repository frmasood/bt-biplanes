import type { SoundEvent } from '../engine/types';

interface MidiNote {
  t: number;
  d: number;
  n: number;
  v: number;
  c: number;
}

type MidiCueMap = Record<string, MidiNote[]>;

export class RetroSoundEngine {
  public enabled = true;
  private ctx: AudioContext | null = null;
  private cues: MidiCueMap = {};
  private musicNodes: AudioNode[] = [];
  private noiseBuf: AudioBuffer | null = null;

  public async loadCues(url = './assets/midi_cues.json'): Promise<void> {
    try {
      const res = await fetch(url);
      if (res.ok) {
        this.cues = (await res.json()) as MidiCueMap;
      }
    } catch {
      // Procedural audio always works without external files
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuf && this.noiseBuf.sampleRate === ctx.sampleRate) {
      return this.noiseBuf;
    }
    const len = Math.floor(ctx.sampleRate * 1.0);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Warm pink-ish noise (less harsh high-frequency hiss than raw white noise)
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.22;
    }
    this.noiseBuf = buf;
    return buf;
  }

  public unlock(): void {
    this.ensureContext();
  }

  public stopMusic(): void {
    for (const node of this.musicNodes) {
      try {
        if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.musicNodes = [];
  }

  public playMidiCue(name: string, maxSeconds = 12): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    const notes = this.cues[name];
    if (!ctx || !notes || notes.length === 0) return;

    this.stopMusic();
    const now = ctx.currentTime + 0.03;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2400;

    const master = ctx.createGain();
    master.gain.value = 0.1;
    filter.connect(master);
    master.connect(ctx.destination);
    this.musicNodes.push(master, filter);

    for (const note of notes) {
      if (note.t > maxSeconds) break;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = 440 * Math.pow(2, (note.n - 69) / 12);

      const start = now + note.t;
      const dur = Math.max(0.05, Math.min(note.d, 1.2));
      const amp = Math.min(1, (note.v / 127) * 0.6);

      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(amp, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, start + dur);

      osc.connect(g);
      g.connect(filter);
      osc.start(start);
      osc.stop(start + dur + 0.02);
      this.musicNodes.push(osc);
    }
  }

  public playEvent(ev: SoundEvent): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    switch (ev) {
      case 'shoot':
        this.playPropGunThump(ctx);
        break;
      case 'hit':
        this.playAirframeHit(ctx);
        break;
      case 'downed':
        this.playEngineCutout(ctx);
        break;
      case 'explode':
        this.playGroundCrash(ctx);
        break;
      case 'eject':
        this.playSoftWhoosh(ctx, 280, 720, 0.16, 0.12);
        break;
      case 'chute':
        this.playParachutePop(ctx);
        break;
      case 'chute_pop':
        this.playSoftWhoosh(ctx, 640, 160, 0.15, 0.14);
        break;
      case 'splat':
        this.playSweep(ctx, 'sine', 240, 68, 0.18, 0.18);
        break;
      case 'rescue':
        this.playWarmChord(ctx, [392.0, 493.88, 587.33, 783.99], 0.05, 0.1);
        break;
      case 'victory':
        this.playMidiCue('victory', 14);
        break;
    }
  }

  /**
   * Warm, muffled mechanical WWI prop-gun "thuk / pop" — zero shrill square-wave laser buzz!
   */
  private playPropGunThump(ctx: AudioContext): void {
    const now = ctx.currentTime;
    const jitter = 0.94 + Math.random() * 0.12;

    // 1. Low chesty percussive pop (sine body transient)
    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'sine';
    body.frequency.setValueAtTime(155 * jitter, now);
    body.frequency.exponentialRampToValueAtTime(46 * jitter, now + 0.038);

    bodyGain.gain.setValueAtTime(0.18, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

    body.connect(bodyGain);
    bodyGain.connect(ctx.destination);
    body.start(now);
    body.stop(now + 0.045);

    // 2. Muffled warm low-passed mechanical air burst (26ms)
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const offset = Math.random() * 0.5;

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(820 * jitter, now);
    lpf.frequency.exponentialRampToValueAtTime(260, now + 0.028);
    lpf.Q.value = 1.1;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.15, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);

    src.connect(lpf);
    lpf.connect(nGain);
    nGain.connect(ctx.destination);
    src.start(now, offset, 0.035);
  }

  /** Tactile wood/canvas/metal airframe bullet thwack */
  private playAirframeHit(ctx: AudioContext): void {
    const now = ctx.currentTime;
    this.playSweep(ctx, 'triangle', 230, 75, 0.065, 0.18);

    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.frequency.value = 620;
    bpf.Q.value = 1.8;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

    src.connect(bpf);
    bpf.connect(g);
    g.connect(ctx.destination);
    src.start(now, Math.random() * 0.4, 0.08);
  }

  /** Crippled 3rd-hit engine stall & sputter into fiery dive */
  private playEngineCutout(ctx: AudioContext): void {
    const now = ctx.currentTime;
    this.playAirframeHit(ctx);

    const osc = ctx.createOscillator();
    const lpf = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, now + 0.02);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.36);

    lpf.type = 'lowpass';
    lpf.frequency.value = 480;

    g.gain.setValueAtTime(0.12, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    osc.connect(lpf);
    lpf.connect(g);
    g.connect(ctx.destination);
    osc.start(now + 0.02);
    osc.stop(now + 0.4);
  }

  /** Deep, physical ground-crash thud & timber crunch */
  private playGroundCrash(ctx: AudioContext): void {
    const now = ctx.currentTime;

    // Deep sub-bass impact thud
    const sub = ctx.createOscillator();
    const subG = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.32);
    subG.gain.setValueAtTime(0.32, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    sub.connect(subG);
    subG.connect(ctx.destination);
    sub.start(now);
    sub.stop(now + 0.36);

    // Warm low-passed wreckage crunch & fire whoosh
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(780, now);
    lpf.frequency.exponentialRampToValueAtTime(140, now + 0.42);

    const nG = ctx.createGain();
    nG.gain.setValueAtTime(0.28, now);
    nG.gain.exponentialRampToValueAtTime(0.001, now + 0.44);

    src.connect(lpf);
    lpf.connect(nG);
    nG.connect(ctx.destination);
    src.start(now, 0, 0.46);
  }

  private playParachutePop(ctx: AudioContext): void {
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(540, now);
    lpf.frequency.exponentialRampToValueAtTime(220, now + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    src.connect(lpf);
    lpf.connect(g);
    g.connect(ctx.destination);
    src.start(now, 0.1, 0.16);
  }

  private playSoftWhoosh(
    ctx: AudioContext,
    fStart: number,
    fEnd: number,
    dur: number,
    vol: number
  ): void {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, fEnd), now + dur);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  private playSweep(
    ctx: AudioContext,
    type: OscillatorType,
    fStart: number,
    fEnd: number,
    dur: number,
    vol: number
  ): void {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(fStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, fEnd), now + dur);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  private playWarmChord(ctx: AudioContext, freqs: number[], stepSec: number, vol: number): void {
    const now = ctx.currentTime;
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = f;
      const st = now + idx * stepSec;
      g.gain.setValueAtTime(0.001, st);
      g.gain.linearRampToValueAtTime(vol, st + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, st + stepSec * 2.2);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(st);
      osc.stop(st + stepSec * 2.4);
    });
  }
}
