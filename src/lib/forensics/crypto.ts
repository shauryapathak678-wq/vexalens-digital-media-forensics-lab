/**
 * Cryptographic SHA-256 Forensics Utilities
 * Complies with NIST FIPS 180-4 standard
 */
import SparkMD5 from 'spark-md5';

export async function calculateEvidenceHashes(data: Blob): Promise<{ sha256: string; md5: string }> {
  const buffer = await data.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return {
    sha256: hashArray.map((byte) => byte.toString(16).padStart(2, '0')).join(''),
    md5: SparkMD5.ArrayBuffer.hash(buffer),
  };
}

export async function calculateSHA256(data: ArrayBuffer | Uint8Array | Blob): Promise<string> {
  let buffer: ArrayBuffer;
  if (data instanceof Blob) {
    buffer = await data.arrayBuffer();
  } else if (data instanceof Uint8Array) {
    buffer = data.buffer as ArrayBuffer;
  } else {
    buffer = data;
  }

  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

export function verifyHashesMatch(hashA: string, hashB: string): boolean {
  if (!hashA || !hashB) return false;
  return hashA.trim().toLowerCase() === hashB.trim().toLowerCase();
}

export function formatShortHash(hash: string, start = 8, end = 8): string {
  if (!hash || hash.length < 20) return hash || '';
  return `${hash.slice(0, start)}...${hash.slice(-end)}`;
}

export function isValidSHA256(hash: string): boolean {
  return /^[a-f0-9]{64}$/i.test(hash.trim());
}
