import { describe, expect, it } from 'vitest';
import { calculateEvidenceHashes } from './crypto';

describe('evidence hashes', () => {
  it('calculates SHA-256 and MD5 from the same original bytes', async () => {
    const hashes = await calculateEvidenceHashes(new Blob(['abc']));

    expect(hashes.sha256).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hashes.md5).toBe('900150983cd24fb0d6963f7d28e17f72');
  });
});
