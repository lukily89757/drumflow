import type { CanonicalDrumVoice } from '../types/drum';

/**
 * Lightweight zero-dependency Web Audio synthesizer for:
 * 1) High-precision metronome click (routed to Mac headphone out -> DTX430K AUX IN)
 * 2) Guide drum stem playback (independent volume 0..100%)
 * 3) Virtual pad preview sound when practicing on keyboard without DTX430K plugged in
 */
class DrumAudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 0.6;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public playClick(accent: boolean, volume = 0.65, when?: number) {
    if (volume <= 0.001) return;
    const ctx = this.ensureContext();
    const t = when ?? ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(accent ? 1480 : 980, t);
    osc.frequency.exponentialRampToValueAtTime(accent ? 1120 : 760, t + 0.03);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(volume * (accent ? 0.55 : 0.35), t + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.055);
  }

  public playDrum(voice: CanonicalDrumVoice, velocity = 100, masterVol = 0.5, when?: number) {
    if (masterVol <= 0.001) return;
    const ctx = this.ensureContext();
    const t = when ?? ctx.currentTime;
    const v = Math.max(0.15, Math.min(1, velocity / 127)) * masterVol;

    switch (voice) {
      case 'kick': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(145, t);
        osc.frequency.exponentialRampToValueAtTime(42, t + 0.14);
        gain.gain.setValueAtTime(v * 0.9, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.26);
        break;
      }
      case 'snare': {
        // Noise snap
        if (this.noiseBuffer) {
          const noise = ctx.createBufferSource();
          noise.buffer = this.noiseBuffer;
          const filter = ctx.createBiquadFilter();
          filter.type = 'highpass';
          filter.frequency.setValueAtTime(1300, t);
          const nGain = ctx.createGain();
          nGain.gain.setValueAtTime(v * 0.45, t);
          nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
          noise.connect(filter);
          filter.connect(nGain);
          nGain.connect(ctx.destination);
          noise.start(t);
          noise.stop(t + 0.18);
        }
        // Body tone
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(210, t);
        osc.frequency.exponentialRampToValueAtTime(115, t + 0.08);
        gain.gain.setValueAtTime(v * 0.45, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.14);
        break;
      }
      case 'hihat_closed':
      case 'hihat_pedal': {
        if (!this.noiseBuffer) break;
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(7200, t);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(v * 0.28, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
        noise.connect(hp);
        hp.connect(gain);
        gain.connect(ctx.destination);
        noise.start(t);
        noise.stop(t + 0.065);
        break;
      }
      case 'hihat_open':
      case 'crash':
      case 'ride': {
        if (!this.noiseBuffer) break;
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(voice === 'ride' ? 8800 : 6200, t);
        bp.Q.setValueAtTime(voice === 'ride' ? 2.4 : 0.9, t);
        const dur = voice === 'crash' ? 0.52 : voice === 'ride' ? 0.32 : 0.24;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(v * (voice === 'crash' ? 0.36 : 0.26), t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
        noise.connect(bp);
        bp.connect(gain);
        gain.connect(ctx.destination);
        noise.start(t);
        noise.stop(t + dur + 0.02);
        break;
      }
      case 'tom_high':
      case 'tom_mid':
      case 'tom_floor': {
        const startFreq = voice === 'tom_high' ? 215 : voice === 'tom_mid' ? 165 : 118;
        const endFreq = startFreq * 0.52;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(startFreq, t);
        osc.frequency.exponentialRampToValueAtTime(endFreq, t + 0.16);
        gain.gain.setValueAtTime(v * 0.65, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.26);
        break;
      }
    }
  }
}

export const audioEngine = new DrumAudioEngine();
