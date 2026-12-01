export interface AudioChunk {
  base64: string;
  mimeType: string;
  startOffsetSec: number;
  endOffsetSec: number;
  durationSec: number;
}

export interface ProcessAudioOptions {
  enhanceAudio: boolean;
  enableChunking: boolean;
  chunkDurationSec?: number;
}

/**
 * Decodes base64 audio only when optional Web Audio filtering is explicitly requested
 * or when a very long recording (> 120s) needs smart pause-based chunking.
 * By default, preserves the original untouched audio stream for maximum Gemini ASR accuracy.
 */
export async function processAndChunkAudio(
  base64Audio: string,
  originalMimeType: string,
  options: ProcessAudioOptions
): Promise<AudioChunk[]> {
  const { enhanceAudio, enableChunking, chunkDurationSec = 90 } = options;

  // If neither enhancement nor chunking is requested, return the original untouched audio
  if (!enhanceAudio && !enableChunking) {
    return [
      {
        base64: base64Audio,
        mimeType: originalMimeType || 'audio/webm',
        startOffsetSec: 0,
        endOffsetSec: 0,
        durationSec: 0,
      },
    ];
  }

  try {
    const rawBase64 = base64Audio.includes('base64,')
      ? base64Audio.split('base64,')[1]
      : base64Audio;
    const binaryString = atob(rawBase64);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }

    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const decodeCtx = new AudioContextClass();
    let decodedBuffer: AudioBuffer;
    try {
      decodedBuffer = await decodeCtx.decodeAudioData(bytes.buffer.slice(0));
    } finally {
      await decodeCtx.close().catch(() => {});
    }

    const totalDuration = decodedBuffer.duration;

    // CRITICAL FOR ACCURACY: If enhanceAudio is OFF and the recording fits in a single pass (<= 120s),
    // send the original untouched audio bytes directly without re-encoding to WAV!
    if (!enhanceAudio && (!enableChunking || totalDuration <= 120)) {
      return [
        {
          base64: base64Audio,
          mimeType: originalMimeType || 'audio/webm',
          startOffsetSec: 0,
          endOffsetSec: Math.round(totalDuration),
          durationSec: Math.round(totalDuration),
        },
      ];
    }

    // Use 24kHz sample rate to preserve Kurdish sibilants and consonant clarity (س، ش، چ، ژ، ڕ، ڵ)
    const targetSampleRate = 24000;
    const totalFrames = Math.max(1, Math.ceil(totalDuration * targetSampleRate));

    const offlineCtx = new OfflineAudioContext(1, totalFrames, targetSampleRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = decodedBuffer;

    if (enhanceAudio) {
      // 1. Gentle High-pass filter at 80Hz to remove low-frequency mic rumble without thinning voice
      const highPass = offlineCtx.createBiquadFilter();
      highPass.type = 'highpass';
      highPass.frequency.value = 80;
      highPass.Q.value = 0.707;

      // 2. Subtle vocal presence filter at 2400Hz (+1.5dB) for consonant articulation
      const presenceBoost = offlineCtx.createBiquadFilter();
      presenceBoost.type = 'peaking';
      presenceBoost.frequency.value = 2400;
      presenceBoost.gain.value = 1.5;
      presenceBoost.Q.value = 0.9;

      // 3. Gentle compression so loud peaks don't clip while keeping background noise floor low
      const compressor = offlineCtx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 20;
      compressor.ratio.value = 1.8;
      compressor.attack.value = 0.01;
      compressor.release.value = 0.2;

      source.connect(highPass);
      highPass.connect(presenceBoost);
      presenceBoost.connect(compressor);
      compressor.connect(offlineCtx.destination);
    } else {
      source.connect(offlineCtx.destination);
    }

    source.start(0);
    const renderedBuffer = await offlineCtx.startRendering();
    const channelData = renderedBuffer.getChannelData(0);

    if (enhanceAudio) {
      // Clean linear peak normalization across the entire buffer (zero waveform distortion)
      let peak = 0;
      for (let i = 0; i < channelData.length; i++) {
        const abs = Math.abs(channelData[i]);
        if (abs > peak) peak = abs;
      }
      if (peak > 0.05 && peak < 0.85) {
        const normGain = Math.min(1.8, 0.92 / peak);
        for (let i = 0; i < channelData.length; i++) {
          channelData[i] = Math.max(-1, Math.min(1, channelData[i] * normGain));
        }
      }
    }

    if (!enableChunking || totalDuration <= 120) {
      const wavBase64 = encodeFloat32ToWavBase64(channelData, targetSampleRate);
      return [
        {
          base64: wavBase64,
          mimeType: 'audio/wav',
          startOffsetSec: 0,
          endOffsetSec: Math.round(totalDuration),
          durationSec: Math.round(totalDuration),
        },
      ];
    }

    // Smart Chunking for long recordings (> 120s): split at natural low-energy pauses
    const chunks: AudioChunk[] = [];
    const samplesPerChunk = Math.floor(chunkDurationSec * targetSampleRate);
    const searchWindow = Math.floor(5 * targetSampleRate);
    let startSample = 0;

    while (startSample < channelData.length) {
      let endSample = Math.min(channelData.length, startSample + samplesPerChunk);

      if (endSample < channelData.length) {
        const windowSize = Math.floor(0.2 * targetSampleRate);
        const minCandidate = Math.max(
          startSample + Math.floor(samplesPerChunk * 0.65),
          endSample - searchWindow
        );
        const maxCandidate = Math.min(channelData.length - windowSize, endSample + searchWindow);
        let bestSplit = endSample;
        let lowestEnergy = Infinity;

        for (let pos = minCandidate; pos <= maxCandidate; pos += Math.floor(windowSize / 2)) {
          let sumSq = 0;
          for (let j = 0; j < windowSize; j++) {
            const v = channelData[pos + j];
            sumSq += v * v;
          }
          if (sumSq < lowestEnergy) {
            lowestEnergy = sumSq;
            bestSplit = pos + Math.floor(windowSize / 2);
          }
        }
        endSample = bestSplit;
      }

      const slice = channelData.subarray(startSample, endSample);
      const startSec = Math.round(startSample / targetSampleRate);
      const endSec = Math.round(endSample / targetSampleRate);

      chunks.push({
        base64: encodeFloat32ToWavBase64(slice, targetSampleRate),
        mimeType: 'audio/wav',
        startOffsetSec: startSec,
        endOffsetSec: endSec,
        durationSec: Math.max(1, endSec - startSec),
      });

      startSample = endSample;
    }

    return chunks;
  } catch {
    return [
      {
        base64: base64Audio,
        mimeType: originalMimeType || 'audio/webm',
        startOffsetSec: 0,
        endOffsetSec: 0,
        durationSec: 0,
      },
    ];
  }
}

function encodeFloat32ToWavBase64(samples: Float32Array, sampleRate: number): string {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return 'data:audio/wav;base64,' + btoa(binary);
}

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/**
 * Offsets timestamp tags like [00:05 - 00:12] by a given number of seconds
 * when stitching progressive audio chunks together.
 */
export function offsetTranscriptTimestamps(text: string, offsetSeconds: number): string {
  if (!offsetSeconds || offsetSeconds <= 0) return text;

  const formatMmSs = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = Math.floor(totalSec % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return text.replace(
    /\[(\d{1,3}):(\d{2})\s*-\s*(\d{1,3}):(\d{2})\]/g,
    (_match, m1, s1, m2, s2) => {
      const start = parseInt(m1, 10) * 60 + parseInt(s1, 10) + offsetSeconds;
      const end = parseInt(m2, 10) * 60 + parseInt(s2, 10) + offsetSeconds;
      return `[${formatMmSs(start)} - ${formatMmSs(end)}]`;
    }
  );
}
