import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { synthesizeOfflineAudioTrack } from './audio';
import { APP_VERSION, computeSha256Hex, isElectronDesktop, saveProductionRecordLocal } from './records';
import { renderSimulationFrame } from './renderer';
import { GameSimulation, ProductionRecord, SimulationConfig } from './types';
import { EXPORT_FPS, FIXED_DT, VIDEO_HEIGHT_PX, VIDEO_WIDTH_PX } from './units';

export interface ExportProgressInfo {
  phase: 'simulating' | 'encoding_audio' | 'finalizing' | 'done';
  currentFrame: number;
  totalFrames: number;
  percent: number;
}

export interface ExportOutcome {
  filename: string;
  mp4Blob: Blob;
  record: ProductionRecord;
  savedDesktopPath?: string;
}

/**
 * Deterministic Offline 1080x1920 @ 60 FPS H.264 + AAC MP4 Video Exporter (Section 14).
 *
 * - Instantiates a clean simulation from `config` & `seed`.
 * - Steps physics deterministically by exact `FIXED_DT = 1/120s` (2 physics steps per 60 FPS video frame).
 * - Renders each frame to a dedicated offscreen `1080 x 1920` canvas (never captures UI, cursor, or controls).
 * - Encodes progressive H.264 video frames + synchronized procedural AAC audio via WebCodecs & mp4-muxer.
 * - Computes SHA-256 hash and writes truthful ProductionRecord.
 */
export async function exportSimulationToMp4(params: {
  createSimulation: (config: SimulationConfig) => GameSimulation;
  config: SimulationConfig;
  createdAtIso: string;
  soundEnabled: boolean;
  abortSignal?: AbortSignal;
  onProgress?: (info: ExportProgressInfo) => void;
}): Promise<ExportOutcome> {
  const { createSimulation, config, createdAtIso, soundEnabled, abortSignal, onProgress } = params;

  if (typeof VideoEncoder === 'undefined') {
    throw new Error(
      'WebCodecs VideoEncoder is not available in this environment. Please run PhysiLoop Dynamics in Windows Desktop (Electron), Chrome, or Edge for hardware/software H.264 MP4 encoding.'
    );
  }

  // Probe supported H.264 profiles at 1080x1920 @ 60fps
  const candidateVideoCodecs = [
    'avc1.64002a', // High Profile Level 4.2 (supports 1080p60)
    'avc1.4d002a', // Main Profile Level 4.2
    'avc1.42002a', // Baseline Profile Level 4.2
    'avc1.42E02a',
  ];

  let chosenVideoCodec: string | null = null;
  for (const codec of candidateVideoCodecs) {
    try {
      const check = await VideoEncoder.isConfigSupported({
        codec,
        width: VIDEO_WIDTH_PX,
        height: VIDEO_HEIGHT_PX,
        bitrate: 8_000_000,
        framerate: EXPORT_FPS,
      });
      if (check.supported) {
        chosenVideoCodec = codec;
        break;
      }
    } catch {
      // Try next profile
    }
  }

  if (!chosenVideoCodec) {
    throw new Error(
      'H.264 (AVC) 1080x1920 @ 60 FPS encoding is not supported by this browser codec build. Use the Windows Electron desktop build or Chrome/Edge with H.264 support.'
    );
  }

  // Probe AAC audio codec support
  let canEncodeAac = false;
  const sampleRate = 48000;
  if (soundEnabled && typeof AudioEncoder !== 'undefined') {
    try {
      const audioCheck = await AudioEncoder.isConfigSupported({
        codec: 'mp4a.40.2',
        sampleRate,
        numberOfChannels: 2,
        bitrate: 128_000,
      });
      canEncodeAac = Boolean(audioCheck.supported);
    } catch {
      canEncodeAac = false;
    }
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width: VIDEO_WIDTH_PX,
      height: VIDEO_HEIGHT_PX,
    },
    ...(canEncodeAac
      ? {
          audio: {
            codec: 'aac',
            sampleRate,
            numberOfChannels: 2,
          },
        }
      : {}),
    fastStart: 'in-memory',
  });

  let encoderError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  videoEncoder.configure({
    codec: chosenVideoCodec,
    width: VIDEO_WIDTH_PX,
    height: VIDEO_HEIGHT_PX,
    bitrate: 8_000_000,
    framerate: EXPORT_FPS,
  });

  // Create dedicated offscreen 1080x1920 rendering surface
  const canvas = document.createElement('canvas');
  canvas.width = VIDEO_WIDTH_PX;
  canvas.height = VIDEO_HEIGHT_PX;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Failed to create 1080x1920 2D rendering context for offline export.');
  }

  const sim = createSimulation(config);
  const maxFrames = Math.ceil(config.maxDurationSeconds * EXPORT_FPS);
  // Extra 1.4 seconds tail hold after challenge finishes so the short final result is clearly readable
  const holdTailFrames = Math.round(1.4 * EXPORT_FPS);
  let postFinishFrames = 0;
  let actualTotalFrames = maxFrames;
  let frameIndex = 0;

  try {
    while (frameIndex < maxFrames + holdTailFrames) {
      if (abortSignal?.aborted) {
        throw new Error('Export cancelled by user.');
      }
      if (encoderError) {
        throw encoderError;
      }

      // Render exact simulation state at timestamp = frameIndex / 60
      const frameState = sim.getRenderState();
      renderSimulationFrame(ctx, frameState, config.background);

      const timestampUs = Math.round((frameIndex * 1_000_000) / EXPORT_FPS);
      const durationUs = Math.round(1_000_000 / EXPORT_FPS);

      const videoFrame = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: durationUs,
      });

      const isKeyFrame = frameIndex % (EXPORT_FPS * 2) === 0;
      videoEncoder.encode(videoFrame, { keyFrame: isKeyFrame });
      videoFrame.close();

      // Backpressure control so memory stays low
      if (videoEncoder.encodeQueueSize > 12) {
        await new Promise<void>((resolve) => {
          const check = () => {
            if (videoEncoder.encodeQueueSize <= 6 || encoderError) resolve();
            else setTimeout(check, 4);
          };
          check();
        });
      }

      frameIndex++;

      if (frameIndex % 6 === 0) {
        const estTotal = sim.isFinished()
          ? frameIndex + (holdTailFrames - postFinishFrames)
          : maxFrames;
        onProgress?.({
          phase: 'simulating',
          currentFrame: frameIndex,
          totalFrames: estTotal,
          percent: Math.min(90, Math.round((frameIndex / Math.max(1, estTotal)) * 88)),
        });
        // Yield briefly to keep UI responsive and Cancel button clickable
        await new Promise((r) => setTimeout(r, 0));
      }

      if (sim.isFinished()) {
        postFinishFrames++;
        if (postFinishFrames >= holdTailFrames) {
          actualTotalFrames = frameIndex;
          break;
        }
      } else if (frameIndex >= maxFrames) {
        actualTotalFrames = frameIndex;
        break;
      }

      // Advance simulation by exactly 2 fixed 1/120s steps = 1/60s
      sim.step(FIXED_DT);
      sim.step(FIXED_DT);
    }

    await videoEncoder.flush();
    videoEncoder.close();

    if (encoderError) {
      throw encoderError;
    }

    const actualDurationSec = actualTotalFrames / EXPORT_FPS;
    const allEvents = sim.getTimelineEvents();

    // Synthesize and encode synchronized AAC audio from actual gameplay event timeline
    if (canEncodeAac && soundEnabled) {
      onProgress?.({
        phase: 'encoding_audio',
        currentFrame: actualTotalFrames,
        totalFrames: actualTotalFrames,
        percent: 93,
      });

      const pcm = synthesizeOfflineAudioTrack(allEvents, actualDurationSec, sampleRate);
      let audioErr: Error | null = null;
      const audioEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          muxer.addAudioChunk(chunk, meta);
        },
        error: (err) => {
          audioErr = err instanceof Error ? err : new Error(String(err));
        },
      });

      audioEncoder.configure({
        codec: 'mp4a.40.2',
        sampleRate,
        numberOfChannels: 2,
        bitrate: 128_000,
      });

      const framesPerChunk = 1024;
      for (let offset = 0; offset < pcm.left.length; offset += framesPerChunk) {
        if (abortSignal?.aborted) {
          audioEncoder.close();
          throw new Error('Export cancelled by user.');
        }
        const len = Math.min(framesPerChunk, pcm.left.length - offset);
        const planar = new Float32Array(len * 2);
        planar.set(pcm.left.subarray(offset, offset + len), 0);
        planar.set(pcm.right.subarray(offset, offset + len), len);

        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: len,
          numberOfChannels: 2,
          timestamp: Math.round((offset * 1_000_000) / sampleRate),
          data: planar,
        });
        audioEncoder.encode(audioData);
        audioData.close();
      }

      await audioEncoder.flush();
      audioEncoder.close();
      if (audioErr) throw audioErr;
    }

    onProgress?.({
      phase: 'finalizing',
      currentFrame: actualTotalFrames,
      totalFrames: actualTotalFrames,
      percent: 97,
    });

    muxer.finalize();
    const mp4Buffer = target.buffer;
    const sha256 = await computeSha256Hex(mp4Buffer);

    const exportedAtIso = new Date().toISOString();
    const simId = `PLD-${config.gameId.toUpperCase()}-${config.seed}-${Date.now().toString(36).toUpperCase()}`;
    const safeGameSlug = config.gameId.replace(/[^a-z0-9-_]/gi, '_');
    const filename = `PhysiLoop_${safeGameSlug}_${config.seed}.mp4`;
    const recordFilename = `PhysiLoop_${safeGameSlug}_${config.seed}.record.json`;

    const finalRenderState = sim.getRenderState();
    const qualityMetrics = sim.getQualityMetrics();

    const record: ProductionRecord = {
      simulationId: simId,
      applicationName: 'PhysiLoop Dynamics',
      applicationVersion: APP_VERSION,
      gameId: config.gameId,
      gameName: sim.metadata.name,
      seed: config.seed,
      createdAt: createdAtIso,
      exportedAt: exportedAtIso,
      config: { ...config },
      finalResult: { ...finalRenderState.result },
      qualitySummary: qualityMetrics,
      eventCount: allEvents.length,
      eventTimelineSample: allEvents.slice(0, 250),
      eventTimelineFullCount: allEvents.length,
      exportedFilename: filename,
      resolution: '1080x1920',
      fps: 60,
      sha256,
    };

    saveProductionRecordLocal(record);

    let savedDesktopPath: string | undefined;
    if (isElectronDesktop() && window.physiloopDesktop) {
      const fullRecordWithAllEvents = {
        ...record,
        eventTimeline: allEvents,
      };
      const res = await window.physiloopDesktop.saveExportedArtifacts({
        mp4Filename: filename,
        mp4Bytes: new Uint8Array(mp4Buffer),
        recordFilename,
        recordJson: JSON.stringify(fullRecordWithAllEvents, null, 2),
      });
      if (res.ok && res.savedVideoPath) {
        savedDesktopPath = res.savedVideoPath;
      }
    } else {
      // Trigger browser download of genuine MP4
      const blob = new Blob([mp4Buffer], { type: 'video/mp4' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }

    onProgress?.({
      phase: 'done',
      currentFrame: actualTotalFrames,
      totalFrames: actualTotalFrames,
      percent: 100,
    });

    return {
      filename,
      mp4Blob: new Blob([mp4Buffer], { type: 'video/mp4' }),
      record,
      savedDesktopPath,
    };
  } finally {
    sim.dispose();
  }
}
