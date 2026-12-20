import { readAudioBytes } from '../api/studioBridge';
import type { AudioStems } from '../types/drum';

/**
 * Dual-stem synchronized Web Audio player for AI-separated songs:
 * - backingTrack (no_drums.wav) plays full accompaniment to Mac output -> DTX430K AUX IN
 * - drumsStem (drums.wav) volume is dynamically controllable from 0% (pure drumless) to 100%
 */
class DualStemAudioPlayer {
  private ctx: AudioContext | null = null;
  private loadedKey: string | null = null;
  private backingBuffer: AudioBuffer | null = null;
  private drumsBuffer: AudioBuffer | null = null;

  private backingSource: AudioBufferSourceNode | null = null;
  private drumsSource: AudioBufferSourceNode | null = null;
  private backingGain: GainNode | null = null;
  private drumsGain: GainNode | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public hasLoadedStems(stems?: AudioStems): boolean {
    if (!stems?.backingTrackPath) return false;
    const key = `${stems.backingTrackPath}|${stems.drumsPath ?? ''}`;
    return this.loadedKey === key && this.backingBuffer !== null;
  }

  public async loadStems(stems?: AudioStems): Promise<boolean> {
    if (!stems?.backingTrackPath) {
      this.clear();
      return false;
    }
    const key = `${stems.backingTrackPath}|${stems.drumsPath ?? ''}`;
    if (this.loadedKey === key && this.backingBuffer) {
      return true;
    }

    this.stop();
    const ctx = this.ensureContext();
    try {
      const bgBytes = await readAudioBytes(stems.backingTrackPath);
      const bgBuf = await ctx.decodeAudioData(bgBytes.slice(0));
      let dBuf: AudioBuffer | null = null;
      if (stems.drumsPath && stems.drumsPath !== stems.backingTrackPath) {
        try {
          const dBytes = await readAudioBytes(stems.drumsPath);
          dBuf = await ctx.decodeAudioData(dBytes.slice(0));
        } catch {
          dBuf = null;
        }
      }
      this.backingBuffer = bgBuf;
      this.drumsBuffer = dBuf;
      this.loadedKey = key;
      return true;
    } catch {
      this.clear();
      return false;
    }
  }

  public start(offsetSec: number, playbackRate: number, backingVol: number, drumsVol: number) {
    this.stop();
    if (!this.backingBuffer) return;
    const ctx = this.ensureContext();
    const safeOffset = Math.max(0, Math.min(this.backingBuffer.duration - 0.05, offsetSec));
    const startWhen = ctx.currentTime + 0.015;

    const bgSrc = ctx.createBufferSource();
    bgSrc.buffer = this.backingBuffer;
    bgSrc.playbackRate.setValueAtTime(playbackRate, startWhen);
    const bgGain = ctx.createGain();
    bgGain.gain.setValueAtTime(backingVol, startWhen);
    bgSrc.connect(bgGain);
    bgGain.connect(ctx.destination);
    bgSrc.start(startWhen, safeOffset);

    this.backingSource = bgSrc;
    this.backingGain = bgGain;

    if (this.drumsBuffer) {
      const dSrc = ctx.createBufferSource();
      dSrc.buffer = this.drumsBuffer;
      dSrc.playbackRate.setValueAtTime(playbackRate, startWhen);
      const dGain = ctx.createGain();
      dGain.gain.setValueAtTime(drumsVol, startWhen);
      dSrc.connect(dGain);
      dGain.connect(ctx.destination);
      dSrc.start(startWhen, safeOffset);

      this.drumsSource = dSrc;
      this.drumsGain = dGain;
    }
  }

  public setVolumes(backingVol: number, drumsVol: number) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.backingGain) {
      this.backingGain.gain.setTargetAtTime(backingVol, now, 0.02);
    }
    if (this.drumsGain) {
      this.drumsGain.gain.setTargetAtTime(drumsVol, now, 0.02);
    }
  }

  public setPlaybackRate(rate: number) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.backingSource) {
      this.backingSource.playbackRate.setTargetAtTime(rate, now, 0.02);
    }
    if (this.drumsSource) {
      this.drumsSource.playbackRate.setTargetAtTime(rate, now, 0.02);
    }
  }

  public stop() {
    if (this.backingSource) {
      try {
        this.backingSource.stop();
      } catch {
        // ignore
      }
      this.backingSource.disconnect();
      this.backingSource = null;
    }
    if (this.drumsSource) {
      try {
        this.drumsSource.stop();
      } catch {
        // ignore
      }
      this.drumsSource.disconnect();
      this.drumsSource = null;
    }
  }

  public clear() {
    this.stop();
    this.backingBuffer = null;
    this.drumsBuffer = null;
    this.loadedKey = null;
  }
}

export const stemPlayer = new DualStemAudioPlayer();
