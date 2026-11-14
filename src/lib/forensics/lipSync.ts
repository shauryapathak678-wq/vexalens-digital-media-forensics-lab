export interface ActivitySample {
  timeSec: number;
  audioRms: number;
  visualMotion: number;
}

export interface ActivityComparison {
  correlation: number | null;
  visualLagSec: number | null;
  sampleCount: number;
}

export interface LipSyncActivityReport {
  durationSec: number;
  analyzedDurationSec: number;
  width: number;
  height: number;
  sampleIntervalSec: number;
  samples: ActivitySample[];
  comparison: ActivityComparison;
}

export interface NormalizedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MAX_ANALYSIS_SECONDS = 60;
const SAMPLE_INTERVAL_SECONDS = 0.5;
const ANALYSIS_WIDTH = 160;
const ANALYSIS_HEIGHT = 90;

export function compareActivitySignals(
  audio: number[],
  visual: number[],
  sampleIntervalSec: number,
  maxLagSamples = 4
): ActivityComparison {
  let bestCorrelation: number | null = null;
  let bestLag = 0;
  let bestCount = 0;

  for (let lag = -maxLagSamples; lag <= maxLagSamples; lag++) {
    const audioValues: number[] = [];
    const visualValues: number[] = [];

    for (let index = 0; index < audio.length; index++) {
      const visualIndex = index + lag;
      if (visualIndex < 0 || visualIndex >= visual.length) continue;
      audioValues.push(audio[index]);
      visualValues.push(visual[visualIndex]);
    }

    if (audioValues.length < 8) continue;
    const audioMean = audioValues.reduce((sum, value) => sum + value, 0) / audioValues.length;
    const visualMean = visualValues.reduce((sum, value) => sum + value, 0) / visualValues.length;
    let covariance = 0;
    let audioVariance = 0;
    let visualVariance = 0;

    for (let index = 0; index < audioValues.length; index++) {
      const audioDelta = audioValues[index] - audioMean;
      const visualDelta = visualValues[index] - visualMean;
      covariance += audioDelta * visualDelta;
      audioVariance += audioDelta * audioDelta;
      visualVariance += visualDelta * visualDelta;
    }

    if (audioVariance === 0 || visualVariance === 0) continue;
    const correlation = covariance / Math.sqrt(audioVariance * visualVariance);
    if (bestCorrelation === null || correlation > bestCorrelation) {
      bestCorrelation = correlation;
      bestLag = lag;
      bestCount = audioValues.length;
    }
  }

  return {
    correlation: bestCorrelation === null ? null : Math.round(bestCorrelation * 1000) / 1000,
    visualLagSec: bestCorrelation === null ? null : Math.round(bestLag * sampleIntervalSec * 100) / 100,
    sampleCount: bestCount,
  };
}

function validateRegion(region: NormalizedRegion): void {
  const valid = [region.x, region.y, region.width, region.height].every(Number.isFinite);
  if (!valid || region.width <= 0 || region.height <= 0 || region.x < 0 || region.y < 0 ||
      region.x + region.width > 1 || region.y + region.height > 1) {
    throw new Error('Select a visual region fully inside the video frame.');
  }
}

function waitForEvent(target: EventTarget, eventName: string, timeoutMs: number): Promise<void> {
  const media = target as HTMLMediaElement;
  if (
    (eventName === 'loadedmetadata' && media.readyState >= HTMLMediaElement.HAVE_METADATA) ||
    (eventName === 'loadeddata' && media.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
  ) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timeout);
      target.removeEventListener(eventName, onEvent);
      target.removeEventListener('error', onError);
    };
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out while decoding video (${eventName}).`));
    }, timeoutMs);
    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('The selected video could not be decoded by this browser.'));
    };
    target.addEventListener(eventName, onEvent, { once: true });
    if (eventName !== 'error') target.addEventListener('error', onError, { once: true });
  });
}

function measureRegionMotion(
  context: CanvasRenderingContext2D,
  region: NormalizedRegion,
  previousFrame: Uint8ClampedArray | undefined
): { motion: number; frame: Uint8ClampedArray } {
  const pixels = context.getImageData(0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT).data;
  const xStart = Math.floor(region.x * ANALYSIS_WIDTH);
  const yStart = Math.floor(region.y * ANALYSIS_HEIGHT);
  const xEnd = Math.max(xStart + 1, Math.ceil((region.x + region.width) * ANALYSIS_WIDTH));
  const yEnd = Math.max(yStart + 1, Math.ceil((region.y + region.height) * ANALYSIS_HEIGHT));
  const frame = new Uint8ClampedArray((xEnd - xStart) * (yEnd - yStart));
  let offset = 0;
  let difference = 0;

  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const pixelOffset = (y * ANALYSIS_WIDTH + x) * 4;
      const luminance = Math.round(
        pixels[pixelOffset] * 0.2126 + pixels[pixelOffset + 1] * 0.7152 + pixels[pixelOffset + 2] * 0.0722
      );
      frame[offset] = luminance;
      if (previousFrame) difference += Math.abs(luminance - previousFrame[offset]);
      offset++;
    }
  }

  return {
    motion: previousFrame && frame.length ? difference / frame.length / 255 : 0,
    frame,
  };
}

export async function analyzeLipSyncActivity(
  videoSourceUrl: string,
  region: NormalizedRegion
): Promise<LipSyncActivityReport> {
  validateRegion(region);
  if (!videoSourceUrl) throw new Error('No video source is available for analysis.');
  const AudioContextClass = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) throw new Error('Web Audio API is not available in this browser.');

  const audioContext = new AudioContextClass();
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = 2048;
  const audioSource = videoSourceUrl;
  const video = document.createElement('video');
  video.preload = 'auto';
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  let mediaSource: MediaElementAudioSourceNode | undefined;

  try {
    const metadataReady = waitForEvent(video, 'loadedmetadata', 15000);
    const frameReady = waitForEvent(video, 'loadeddata', 15000);
    video.src = audioSource;
    mediaSource = audioContext.createMediaElementSource(video);
    mediaSource.connect(analyser);
    const playback = video.play();
    const resume = audioContext.resume();
    await metadataReady;
    await frameReady;
    await Promise.all([playback, resume]).catch(() => {
      throw new Error('The browser could not start synchronized audio/video decoding. Press Analyze from the page and retry.');
    });

    if (!Number.isFinite(video.duration) || video.duration <= 0 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      throw new Error('The video duration or frame dimensions could not be read.');
    }

    const analyzedDurationSec = Math.min(video.duration, MAX_ANALYSIS_SECONDS);
    if (analyzedDurationSec < SAMPLE_INTERVAL_SECONDS * 8) {
      throw new Error('At least four seconds of decodable video are required for timing comparison.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = ANALYSIS_WIDTH;
    canvas.height = ANALYSIS_HEIGHT;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas pixel sampling is unavailable in this browser.');

    const count = Math.floor(analyzedDurationSec / SAMPLE_INTERVAL_SECONDS) + 1;
    const samples: ActivitySample[] = [];
    const audioWaveform = new Float32Array(analyser.fftSize);
    let previousFrame: Uint8ClampedArray | undefined;

    for (let index = 0; index < count; index++) {
      const targetTime = Math.min(index * SAMPLE_INTERVAL_SECONDS, analyzedDurationSec);
      while (!video.ended && video.currentTime + 0.02 < targetTime) {
        await new Promise((resolve) => window.setTimeout(resolve, 40));
      }
      if (video.ended && video.currentTime < targetTime - SAMPLE_INTERVAL_SECONDS) break;
      const timeSec = Math.min(video.currentTime, analyzedDurationSec);
      context.drawImage(video, 0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
      const measured = measureRegionMotion(context, region, previousFrame);
      previousFrame = measured.frame;
      analyser.getFloatTimeDomainData(audioWaveform);
      const audioRms = Math.sqrt(
        audioWaveform.reduce((sum, sample) => sum + sample * sample, 0) / audioWaveform.length
      );
      samples.push({
        timeSec,
        audioRms,
        visualMotion: measured.motion,
      });
    }
    video.pause();

    if (samples.length < 8) {
      throw new Error('The browser ended playback before enough synchronized samples could be collected.');
    }

    const comparison = compareActivitySignals(
      samples.map((sample) => sample.audioRms),
      samples.map((sample) => sample.visualMotion),
      SAMPLE_INTERVAL_SECONDS
    );

    return {
      durationSec: video.duration,
      analyzedDurationSec: samples[samples.length - 1].timeSec,
      width: video.videoWidth,
      height: video.videoHeight,
      sampleIntervalSec: SAMPLE_INTERVAL_SECONDS,
      samples,
      comparison,
    };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    mediaSource?.disconnect();
    analyser.disconnect();
    await audioContext.close();
  }
}
