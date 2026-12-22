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

  public async loadCues(url = './assets/midi_cues.json'): Promise<void> {
    try {
      const res = await fetch(url);
      if (res.ok) {
        this.cues = (await res.json()) as MidiCueMap;
      }
    } catch {
      // Fallback procedural tones always work even if cues fail to load
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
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
        // ignore already stopped nodes
      }
    }
    this.musicNodes = [];
  }

  /** Play one of the original 2004 Morpheme MIDI melodies ('intro' or 'victory') */
  public playMidiCue(name: string, maxSeconds = 12): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    const notes = this.cues[name];
    if (!ctx || !notes || notes.length === 0) return;

    this.stopMusic();
    const now = ctx.currentTime + 0.03;
    const master = ctx.createGain();
    master.gain.value = 0.12;
    master.connect(ctx.destination);
    this.musicNodes.push(master);

    for (const note of notes) {
      if (note.t > maxSeconds) break;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = note.c % 2 === 0 ? 'square' : 'triangle';
      osc.frequency.value = 440 * Math.pow(2, (note.n - 69) / 12);

      const start = now + note.t;
      const dur = Math.max(0.04, Math.min(note.d, 1.2));
      const amp = Math.min(1, (note.v / 127) * 0.65);

      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(amp, start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, start + dur);

      osc.connect(g);
      g.connect(master);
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
        this.playNoiseBurst(ctx, 0.055, 1600, 420, 0.16);
        this.playSweep(ctx, 'square', 380, 110, 0.05, 0.1);
        break;
      case 'hit':
        if (this.cues.hit?.length) this.playShortCue(ctx, this.cues.hit);
        else this.playSweep(ctx, 'sawtooth', 260, 90, 0.12, 0.18);
        break;
      case 'explode':
        this.playNoiseBurst(ctx, 0.38, 700, 80, 0.28);
        this.playSweep(ctx, 'sawtooth', 160, 38, 0.34, 0.2);
        break;
      case 'eject':
        if (this.cues.eject?.length) this.playShortCue(ctx, this.cues.eject);
        else this.playSweep(ctx, 'triangle', 320, 880, 0.18, 0.18);
        break;
      case 'chute':
        this.playNoiseBurst(ctx, 0.11, 900, 300, 0.14);
        this.playSweep(ctx, 'sine', 240, 420, 0.12, 0.12);
        break;
      case 'chute_pop':
        this.playSweep(ctx, 'sawtooth', 520, 130, 0.14, 0.18);
        break;
      case 'splat':
        this.playSweep(ctx, 'triangle', 500, 120, 0.22, 0.2);
        break;
      case 'rescue':
        this.playArp(ctx, [523.25, 659.25, 783.99, 1046.5], 0.055, 0.14);
        break;
      case 'victory':
        this.playMidiCue('victory', 14);
        break;
    }
  }

  private playShortCue(ctx: AudioContext, notes: MidiNote[]): void {
    const now = ctx.currentTime;
    for (const n of notes.slice(0, 8)) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = 440 * Math.pow(2, (n.n - 69) / 12);
      const st = now + n.t * 0.5;
      const dur = Math.max(0.04, Math.min(0.25, n.d));
      g.gain.setValueAtTime(0.11, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(st);
      osc.stop(st + dur + 0.01);
    }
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

  private playArp(ctx: AudioContext, freqs: number[], stepSec: number, vol: number): void {
    const now = ctx.currentTime;
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = f;
      const st = now + idx * stepSec;
      g.gain.setValueAtTime(vol, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + stepSec * 1.4);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(st);
      osc.stop(st + stepSec * 1.5);
    });
  }

  private playNoiseBurst(
    ctx: AudioContext,
    dur: number,
    fStart: number,
    fEnd: number,
    vol: number
  ): void {
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const now = ctx.currentTime;
    filter.frequency.setValueAtTime(fStart, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, fEnd), now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(ctx.destination);
    src.start(now);
  }
}
