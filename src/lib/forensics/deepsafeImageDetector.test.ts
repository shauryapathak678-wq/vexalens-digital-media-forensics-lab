import { describe, expect, it } from 'vitest';
import {
  parseDeepSafeAnalysis,
  type DeepSafeImageAnalysis,
  type DeepSafeModelResult,
} from './deepsafeImageDetector';

const image = {
  mime_type: 'image/png',
  format: 'PNG',
  width: 640,
  height: 480,
  sha256: 'ab'.repeat(32),
};

function modelResult(
  modelId: 'npr_deepfakedetection' | 'universalfakedetect',
  classification: 'fake' | 'real',
): DeepSafeModelResult {
  const score = classification === 'fake' ? 0.82 : 0.18;
  return {
    model_id: modelId,
    model_name: modelId,
    model_version: '1.0.0',
    status: 'completed',
    score,
    score_meaning: 'Uncalibrated sigmoid fake-class score.',
    threshold: 0.5,
    classification,
    inference_time_seconds: 0.2,
    raw_output: { probability: score },
    error: null,
  };
}

function response(): DeepSafeImageAnalysis {
  return {
    provider: 'DeepSafe',
    provider_revision: 'revision',
    analysis_version: '1.0.0',
    investigation_id: 'investigation-1',
    evidence_id: 'evidence-1',
    file_name: 'evidence.png',
    mime_type: 'image/png',
    file_size: 1024,
    image: { ...image },
    models: {
      npr_deepfakedetection: modelResult('npr_deepfakedetection', 'fake'),
      universalfakedetect: modelResult('universalfakedetect', 'real'),
    },
    ensemble: {
      method: 'Hard voting',
      assessment: 'inconclusive',
      fake_votes: 1,
      total_votes: 2,
      score: null,
      observations: ['The available detectors produced different classifications.'],
    },
    processing_status: 'completed',
    duration_ms: 400,
    analyzed_at: '2026-11-14T00:00:00Z',
    error_detail: null,
  };
}

describe('DeepSafe response parsing', () => {
  it('preserves separate model classifications and an inconclusive assessment', () => {
    const parsed = parseDeepSafeAnalysis(response());

    expect(parsed.models.npr_deepfakedetection.classification).toBe('fake');
    expect(parsed.models.universalfakedetect.classification).toBe('real');
    expect(parsed.ensemble.assessment).toBe('inconclusive');
    expect(parsed.ensemble.score).toBeNull();
  });

  it('preserves one model failure without inventing a negative result', () => {
    const value = response();
    value.models.universalfakedetect = {
      ...value.models.universalfakedetect,
      status: 'unavailable',
      score: null,
      classification: null,
      error: 'The model service timed out.',
    };
    value.ensemble.assessment = 'inconclusive';
    value.ensemble.total_votes = 1;
    value.processing_status = 'partial';

    const parsed = parseDeepSafeAnalysis(value);

    expect(parsed.models.universalfakedetect.status).toBe('unavailable');
    expect(parsed.models.universalfakedetect.classification).toBeNull();
    expect(parsed.processing_status).toBe('partial');
  });

  it('rejects invalid hashes, dimensions, and completed model scores', () => {
    const invalidHash = response();
    invalidHash.image.sha256 = 'not-a-hash';
    expect(() => parseDeepSafeAnalysis(invalidHash)).toThrow('invalid image metadata');

    const invalidDimension = response();
    invalidDimension.image.width = 0;
    expect(() => parseDeepSafeAnalysis(invalidDimension)).toThrow('invalid image metadata');

    const invalidScore = response();
    invalidScore.models.npr_deepfakedetection.score = 1.2;
    expect(() => parseDeepSafeAnalysis(invalidScore)).toThrow('invalid score or classification');
  });
});
