import { describe, expect, it } from 'vitest';
import { compareActivitySignals } from './lipSync';

describe('compareActivitySignals', () => {
  it('reports a positive lag when the visual activity follows the audio activity', () => {
    const audio = [0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0];
    const visual = [0, ...audio.slice(0, -1)];

    const result = compareActivitySignals(audio, visual, 0.5, 2);

    expect(result.visualLagSec).toBe(0.5);
    expect(result.correlation).toBe(1);
    expect(result.sampleCount).toBeGreaterThanOrEqual(8);
  });

  it('does not produce a timing estimate when either signal has no variation', () => {
    const result = compareActivitySignals(Array(20).fill(0), Array(20).fill(0.4), 0.5);

    expect(result).toEqual({ correlation: null, visualLagSec: null, sampleCount: 0 });
  });

  it('does not estimate correlation from too few paired samples', () => {
    const result = compareActivitySignals([0, 1, 0, 1], [0, 1, 0, 1], 0.5);

    expect(result.correlation).toBeNull();
    expect(result.visualLagSec).toBeNull();
  });
});
