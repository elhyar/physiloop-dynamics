import { GameplayEvent } from './types';

/**
 * Original Procedural Sound Engine (Section 13).
 *
 * Synthesizes 100% original, royalty-free physical sound effects synchronized with real
 * collision impulses and gameplay events:
 * - Live Web Audio API synthesizer with polyphony limiter & soft compressor (prevents clipping).
 * - Deterministic Offline Float32 PCM renderer from the actual GameplayEvent timeline for MP4 AAC encoding.
 */
export class ProceduralSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private enabled = true;
  private recentTriggerTimestamps: number[] = [];

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(enabled ? 0.65 : 0.0, this.ctx.currentTime, 0.015);
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 12;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.12;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.enabled ? 0.65 : 0;

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playEvents(events: GameplayEvent[]): void {
    if (!this.enabled || events.length === 0) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    // Prune polyphony window (max 14 sound triggers per 60ms window to prevent clipping)
    this.recentTriggerTimestamps = this.recentTriggerTimestamps.filter((t) => now - t < 0.06);

    for (const ev of events) {
      const isPriority =
        ev.type === 'final_success' ||
        ev.type === 'final_timeout' ||
        ev.type === 'musical_note' ||
        ev.type === 'glass_break';

      if (!isPriority && this.recentTriggerTimestamps.length >= 14) {
        continue;
      }
      this.recentTriggerTimestamps.push(now);
      this.triggerSingleLiveSound(ctx, this.masterGain, ev, now);
    }
  }

  private triggerSingleLiveSound(
    ctx: AudioContext,
    dest: AudioNode,
    ev: GameplayEvent,
    now: number
  ): void {
    const semiScale = Math.pow(2, (ev.pitchSemitoneOffset ?? 0) / 12);
    const amp = Math.max(0.05, Math.min(0.85, ev.intensity * 0.42));

    switch (ev.type) {
      case 'bounce': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        const baseFreq = (185 + ev.intensity * 130) * semiScale;
        osc.frequency.setValueAtTime(baseFreq * 1.35, now);
        osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.68, now + 0.065);
        gain.gain.setValueAtTime(amp * 0.75, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
        osc.connect(gain).connect(dest);
        osc.start(now);
        osc.stop(now + 0.08);
        break;
      }

      case 'glass_break': {
        // Crystalline multi-partial chime + crisp filtered noise burst
        const freqs = [1480, 2210, 3120].map((f) => f * semiScale);
        for (let i = 0; i < freqs.length; i++) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freqs[i], now + i * 0.008);
          osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.72, now + 0.16);
          gain.gain.setValueAtTime(amp * 0.34, now + i * 0.008);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
          osc.connect(gain).connect(dest);
          osc.start(now + i * 0.008);
          osc.stop(now + 0.19);
        }
        this.playFilteredNoise(ctx, dest, now, 0.11, 2800, amp * 0.45);
        break;
      }

      case 'block_destroy': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const f = (340 + ev.intensity * 200) * semiScale;
        osc.frequency.setValueAtTime(f, now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.52, now + 0.048);
        gain.gain.setValueAtTime(amp * 0.55, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
        osc.connect(gain).connect(dest);
        osc.start(now);
        osc.stop(now + 0.06);
        break;
      }

      case 'mechanical_click': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(620 * semiScale, now);
        osc.frequency.exponentialRampToValueAtTime(240 * semiScale, now + 0.025);
        gain.gain.setValueAtTime(amp * 0.28, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
        osc.connect(gain).connect(dest);
        osc.start(now);
        osc.stop(now + 0.035);
        break;
      }

      case 'metallic_crush': {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();
        osc1.type = 'triangle';
        osc2.type = 'sawtooth';
        osc1.frequency.setValueAtTime(145 * semiScale, now);
        osc1.frequency.exponentialRampToValueAtTime(88 * semiScale, now + 0.14);
        osc2.frequency.setValueAtTime(298 * semiScale, now);
        osc2.frequency.exponentialRampToValueAtTime(170 * semiScale, now + 0.12);
        gain.gain.setValueAtTime(amp * 0.52, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(dest);
        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 0.16);
        osc2.stop(now + 0.16);
        break;
      }

      case 'multiply_pop': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        const f0 = 310 * semiScale;
        osc.frequency.setValueAtTime(f0, now);
        osc.frequency.exponentialRampToValueAtTime(f0 * 1.72, now + 0.065);
        gain.gain.setValueAtTime(amp * 0.58, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
        osc.connect(gain).connect(dest);
        osc.start(now);
        osc.stop(now + 0.08);
        break;
      }

      case 'musical_note': {
        const midi = ev.midiNote ?? 64;
        const freq = 440 * Math.pow(2, (midi - 69) / 12);
        const osc = ctx.createOscillator();
        const overtone = ctx.createOscillator();
        const gain = ctx.createGain();
        const overGain = ctx.createGain();
        osc.type = 'sine';
        overtone.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        overtone.frequency.setValueAtTime(freq * 2, now);

        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(amp * 0.72, now + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

        overGain.gain.setValueAtTime(amp * 0.18, now);
        overGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

        osc.connect(gain).connect(dest);
        overtone.connect(overGain).connect(dest);
        osc.start(now);
        overtone.start(now);
        osc.stop(now + 0.36);
        overtone.stop(now + 0.16);
        break;
      }

      case 'chain_pulse': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        const f = 220 * semiScale;
        osc.frequency.setValueAtTime(f * 1.8, now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.55, now + 0.14);
        gain.gain.setValueAtTime(amp * 0.65, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.connect(gain).connect(dest);
        osc.start(now);
        osc.stop(now + 0.17);
        break;
      }

      case 'sword_hit':
      case 'sword_clash': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const f = (ev.type === 'sword_clash' ? 1120 : 540) * semiScale;
        osc.frequency.setValueAtTime(f, now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.62, now + 0.09);
        gain.gain.setValueAtTime(amp * 0.55, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        osc.connect(gain).connect(dest);
        osc.start(now);
        osc.stop(now + 0.11);
        break;
      }

      case 'elimination': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(320 * semiScale, now);
        osc.frequency.exponentialRampToValueAtTime(135 * semiScale, now + 0.14);
        gain.gain.setValueAtTime(amp * 0.55, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.connect(gain).connect(dest);
        osc.start(now);
        osc.stop(now + 0.17);
        break;
      }

      case 'stage_complete': {
        const notes = [523.25, 659.25];
        notes.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, now + idx * 0.06);
          gain.gain.setValueAtTime(0.22, now + idx * 0.06);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.18);
          osc.connect(gain).connect(dest);
          osc.start(now + idx * 0.06);
          osc.stop(now + idx * 0.06 + 0.2);
        });
        break;
      }

      case 'final_success': {
        const chord = [523.25, 659.25, 783.99, 1046.5];
        chord.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, now + idx * 0.055);
          gain.gain.setValueAtTime(0.24, now + idx * 0.055);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.055 + 0.45);
          osc.connect(gain).connect(dest);
          osc.start(now + idx * 0.055);
          osc.stop(now + idx * 0.055 + 0.48);
        });
        break;
      }

      case 'final_timeout': {
        const tones = [349.23, 293.66];
        tones.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, now + idx * 0.11);
          gain.gain.setValueAtTime(0.22, now + idx * 0.11);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.32);
          osc.connect(gain).connect(dest);
          osc.start(now + idx * 0.11);
          osc.stop(now + idx * 0.11 + 0.35);
        });
        break;
      }
    }
  }

  private playFilteredNoise(
    ctx: AudioContext,
    dest: AudioNode,
    now: number,
    duration: number,
    centerFreq: number,
    gainLevel: number
  ): void {
    const sampleCount = Math.max(64, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lfsr = 0xACE1;
    for (let i = 0; i < sampleCount; i++) {
      lfsr ^= lfsr << 13;
      lfsr ^= lfsr >>> 17;
      lfsr ^= lfsr << 5;
      const env = Math.exp((-i / sampleCount) * 5.0);
      data[i] = (((lfsr & 0xffff) / 32768) - 1.0) * env;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = centerFreq;
    filter.Q.value = 1.8;

    const gain = ctx.createGain();
    gain.gain.value = gainLevel;
    src.connect(filter).connect(gain).connect(dest);
    src.start(now);
  }
}

/**
 * Deterministic Offline PCM Audio Synthesizer for MP4 Export (Section 13 & 14).
 * Renders stereo 48 kHz Float32 audio directly from the exact GameplayEvent timeline,
 * applying polyphony deduplication and soft tanh mastering so there is zero clipping.
 */
export function synthesizeOfflineAudioTrack(
  events: GameplayEvent[],
  durationSeconds: number,
  sampleRate = 48000
): { left: Float32Array; right: Float32Array; sampleRate: number } {
  const totalSamples = Math.max(1, Math.ceil(durationSeconds * sampleRate));
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  // Deduplicate excessive simultaneous triggers per 50ms bucket
  const bucketCounts = new Map<number, number>();

  for (const ev of events) {
    if (ev.time < 0 || ev.time >= durationSeconds) continue;
    const bucket = Math.floor(ev.time * 20);
    const used = bucketCounts.get(bucket) ?? 0;
    const isPriority =
      ev.type === 'final_success' ||
      ev.type === 'final_timeout' ||
      ev.type === 'musical_note' ||
      ev.type === 'glass_break';
    if (!isPriority && used >= 12) continue;
    bucketCounts.set(bucket, used + 1);

    const startSample = Math.floor(ev.time * sampleRate);
    renderEventIntoPcm(left, right, startSample, sampleRate, ev);
  }

  // Soft limiter pass to prevent clipping
  for (let i = 0; i < totalSamples; i++) {
    left[i] = Math.tanh(left[i] * 0.85) * 0.92;
    right[i] = Math.tanh(right[i] * 0.85) * 0.92;
  }

  return { left, right, sampleRate };
}

function renderEventIntoPcm(
  left: Float32Array,
  right: Float32Array,
  startSample: number,
  sampleRate: number,
  ev: GameplayEvent
): void {
  const semiScale = Math.pow(2, (ev.pitchSemitoneOffset ?? 0) / 12);
  const amp = Math.max(0.05, Math.min(0.75, ev.intensity * 0.36));

  const addChirp = (
    fStart: number,
    fEnd: number,
    durSec: number,
    gain: number,
    offsetSec = 0,
    harmonic2 = 0
  ) => {
    const offsetSamples = Math.floor(offsetSec * sampleRate);
    const len = Math.floor(durSec * sampleRate);
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const idx = startSample + offsetSamples + i;
      if (idx < 0 || idx >= left.length) break;
      const tNorm = i / len;
      const freq = fStart * Math.pow(fEnd / fStart, tNorm);
      phase += (2 * Math.PI * freq) / sampleRate;
      const attack = Math.min(1, i / (sampleRate * 0.004));
      const decay = Math.exp(-tNorm * 5.2);
      let s = Math.sin(phase);
      if (harmonic2 > 0) s += harmonic2 * Math.sin(phase * 2);
      const val = s * gain * attack * decay;
      left[idx] += val;
      right[idx] += val;
    }
  };

  switch (ev.type) {
    case 'bounce': {
      const base = (185 + ev.intensity * 130) * semiScale;
      addChirp(base * 1.35, base * 0.68, 0.075, amp * 0.72);
      break;
    }
    case 'glass_break': {
      addChirp(1480 * semiScale, 1080 * semiScale, 0.16, amp * 0.32, 0, 0.25);
      addChirp(2210 * semiScale, 1650 * semiScale, 0.15, amp * 0.28, 0.008, 0.2);
      addChirp(3120 * semiScale, 2200 * semiScale, 0.14, amp * 0.24, 0.016);
      break;
    }
    case 'block_destroy': {
      const f = (340 + ev.intensity * 200) * semiScale;
      addChirp(f, f * 0.52, 0.055, amp * 0.55, 0, 0.2);
      break;
    }
    case 'mechanical_click': {
      addChirp(620 * semiScale, 240 * semiScale, 0.03, amp * 0.28, 0, 0.35);
      break;
    }
    case 'metallic_crush': {
      addChirp(150 * semiScale, 88 * semiScale, 0.15, amp * 0.48, 0, 0.45);
      addChirp(298 * semiScale, 170 * semiScale, 0.13, amp * 0.3, 0);
      break;
    }
    case 'multiply_pop': {
      const f0 = 310 * semiScale;
      addChirp(f0, f0 * 1.72, 0.075, amp * 0.58);
      break;
    }
    case 'musical_note': {
      const midi = ev.midiNote ?? 64;
      const freq = 440 * Math.pow(2, (midi - 69) / 12);
      addChirp(freq, freq, 0.34, amp * 0.68, 0, 0.22);
      break;
    }
    case 'chain_pulse': {
      const f = 220 * semiScale;
      addChirp(f * 1.8, f * 0.55, 0.16, amp * 0.62, 0, 0.18);
      break;
    }
    case 'sword_hit':
    case 'sword_clash': {
      const f = (ev.type === 'sword_clash' ? 1120 : 540) * semiScale;
      addChirp(f, f * 0.62, 0.1, amp * 0.52, 0, 0.35);
      break;
    }
    case 'elimination': {
      addChirp(320 * semiScale, 135 * semiScale, 0.16, amp * 0.52);
      break;
    }
    case 'stage_complete': {
      addChirp(523.25, 523.25, 0.18, 0.22, 0);
      addChirp(659.25, 659.25, 0.20, 0.22, 0.06);
      break;
    }
    case 'final_success': {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        addChirp(f, f, 0.46, 0.22, idx * 0.055, 0.15);
      });
      break;
    }
    case 'final_timeout': {
      [349.23, 293.66].forEach((f, idx) => {
        addChirp(f, f, 0.34, 0.22, idx * 0.11, 0.2);
      });
      break;
    }
  }
}
