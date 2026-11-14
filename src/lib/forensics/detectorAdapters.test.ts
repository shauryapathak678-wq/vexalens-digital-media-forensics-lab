import { describe, it, expect } from 'vitest';
import {
  SpectralPRNUAdapter,
  FaceBoundarySeamAdapter,
  C2PAProvenanceAdapter,
  evaluateMultiModelConsensus,
  getDefaultDetectorAdapters,
} from './detectorAdapters';
import { NormalizedDetectorOutput } from '@/types/forensics';

describe('Multi-Model Detector Adapter Architecture (Module 4)', () => {
  it('instantiates all default registered forensic adapters with valid metadata', () => {
    const adapters = getDefaultDetectorAdapters();
    expect(adapters.length).toBeGreaterThanOrEqual(4);

    adapters.forEach((adapter) => {
      expect(adapter.id).toBeTruthy();
      expect(adapter.name).toBeTruthy();
      expect(adapter.version).toBeTruthy();
      expect(adapter.supportedMedia.length).toBeGreaterThan(0);
      expect(adapter.scoreSemantics).toBeTruthy();
      expect(adapter.limitations.length).toBeGreaterThan(0);
      expect(typeof adapter.isConfigured()).toBe('boolean');
    });
  });

  it('safely handles missing dataUrl without crashing', async () => {
    const spectralAdapter = new SpectralPRNUAdapter();
    const result = await spectralAdapter.analyze({
      mediaId: 'test_item',
      fileName: 'test.jpg',
      mediaType: 'image',
    });

    expect(result.status).toBe('failed');
    expect(result.verdict).toBe('unavailable');
    expect(result.errorMessage).toContain('Missing dataUrl');
  });

  it('evaluates consensus without blindly averaging incompatible scores', () => {
    const mockOutputs: NormalizedDetectorOutput[] = [
      {
        adapterId: 'spectral-prnu-v2',
        adapterName: 'Spectral-PRNU',
        version: '2.4',
        status: 'completed',
        verdict: 'ai_generated',
        rawScore: 84.5,
        scoreSemantics: 'Checkerboard harmonic index 0-100',
        observations: ['Elevated grid harmonics'],
        alternativeExplanations: [],
        limitations: [],
        latencyMs: 120,
      },
      {
        adapterId: 'face-seam-v1',
        adapterName: 'Face Boundary Seam',
        version: '1.3',
        status: 'completed',
        verdict: 'authentic',
        rawScore: 12.0,
        scoreSemantics: 'Boundary seam gradient disparity 0-100%',
        observations: ['Continuous skin-tone gradients'],
        alternativeExplanations: [],
        limitations: [],
        latencyMs: 65,
      },
    ];

    const consensus = evaluateMultiModelConsensus('media_01', mockOutputs);

    expect(consensus.consensusState).toBe('divergence');
    expect(consensus.consensusExplanation).toContain('Divergence observed');
    expect(consensus.consensusExplanation).toContain('Models must not be averaged');
    expect(consensus.recommendedFurtherWork.length).toBeGreaterThan(0);
  });

  it('surfaces agreement when multiple independent models observe synthetic artifacts', () => {
    const mockOutputs: NormalizedDetectorOutput[] = [
      {
        adapterId: 'spectral-prnu-v2',
        adapterName: 'Spectral-PRNU',
        version: '2.4',
        status: 'completed',
        verdict: 'ai_generated',
        rawScore: 88.0,
        scoreSemantics: 'Checkerboard harmonic index',
        observations: ['Upsampling harmonics'],
        alternativeExplanations: [],
        limitations: [],
        latencyMs: 110,
      },
      {
        adapterId: 'c2pa-provenance-v1',
        adapterName: 'C2PA Provenance',
        version: '1.0',
        status: 'completed',
        verdict: 'ai_generated',
        scoreSemantics: 'Claim assertion',
        observations: ['Declared as trainedAlgorithmicMedia'],
        alternativeExplanations: [],
        limitations: [],
        latencyMs: 15,
      },
    ];

    const consensus = evaluateMultiModelConsensus('media_02', mockOutputs);

    expect(consensus.consensusState).toBe('agreement');
    expect(consensus.consensusExplanation).toContain('agree');
  });

  it('identifies insufficient detector output when fewer than 2 models complete successfully', () => {
    const singleOutput: NormalizedDetectorOutput[] = [
      {
        adapterId: 'spectral-prnu-v2',
        adapterName: 'Spectral-PRNU',
        version: '2.4',
        status: 'completed',
        verdict: 'authentic',
        scoreSemantics: 'Spectral score',
        observations: [],
        alternativeExplanations: [],
        limitations: [],
        latencyMs: 50,
      },
    ];

    const consensus = evaluateMultiModelConsensus('media_03', singleOutput);
    expect(consensus.consensusState).toBe('insufficient_detectors');
  });
});
