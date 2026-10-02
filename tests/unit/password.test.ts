import { describe, expect, it } from 'vitest';
import {
  checkPasswordPolicy,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  safeEqual,
  verifyPassword,
} from '@/server/auth/password';

/**
 * Password hashing is the single most security-critical unit in the system.
 * These tests assert behaviour that must never silently regress.
 */
describe('password hashing', () => {
  it('produces a verifiable digest', async () => {
    const { hash } = await hashPassword('correct horse battery staple');
    const result = await verifyPassword('correct horse battery staple', hash);

    expect(result.valid).toBe(true);
    expect(result.needsRehash).toBe(false);
    expect(result.version).toBe(1);
  });

  it('rejects an incorrect password', async () => {
    const { hash } = await hashPassword('correct horse battery staple');
    const result = await verifyPassword('Correct horse battery stapl', hash);

    expect(result.valid).toBe(false);
  });

  it('salts each hash independently', async () => {
    const first = await hashPassword('same password');
    const second = await hashPassword('same password');

    // Identical passwords must not produce identical digests.
    expect(first.hash).not.toBe(second.hash);
    expect(await verifyPassword('same password', first.hash)).toMatchObject({ valid: true });
    expect(await verifyPassword('same password', second.hash)).toMatchObject({ valid: true });
  });

  it('never stores the plaintext in the digest', async () => {
    const password = 'plaintext-should-never-appear-12345';
    const { hash } = await hashPassword(password);
    expect(hash).not.toContain(password);
  });

  it('fails closed on an unrecognised digest format', async () => {
    const result = await verifyPassword('anything', 'not-a-valid-digest');
    expect(result.valid).toBe(false);
    expect(result.needsRehash).toBe(true);
  });

  it('fails closed on a tampered digest with valid structure', async () => {
    const { hash } = await hashPassword('password-one');
    const parts = hash.split('$');
    const tampered = [...parts];
    // Flip the final byte of the derived hash.
    const last = tampered[6] ?? '';
    tampered[6] = `${last.startsWith('a') ? 'b' : 'a'}${last.slice(1)}`;

    const result = await verifyPassword('password-one', tampered.join('$'));
    expect(result.valid).toBe(false);
  });

  it('generates high-entropy opaque tokens', () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateOpaqueToken()));
    expect(tokens.size).toBe(200);
    for (const token of tokens) {
      // base64url of 32 bytes → 43 chars, no padding.
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
  });

  it('hashes tokens deterministically for storage lookup', () => {
    const token = generateOpaqueToken();
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).toHaveLength(64);
    expect(hashToken(token)).not.toBe(token);
    expect(hashToken(generateOpaqueToken())).not.toBe(hashToken(token));
  });
});

describe('safeEqual', () => {
  it('compares equal strings', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
  });

  it('rejects different strings of equal length', () => {
    expect(safeEqual('abc', 'abd')).toBe(false);
  });

  it('rejects different lengths without throwing', () => {
    expect(safeEqual('abc', 'abcdef')).toBe(false);
  });
});

describe('password policy', () => {
  it('accepts a strong passphrase', () => {
    const result = checkPasswordPolicy('orbital-machinery-9271-vector');
    expect(result.ok).toBe(true);
    expect(result.problems).toEqual([]);
  });

  it('rejects short passwords', () => {
    const result = checkPasswordPolicy('short');
    expect(result.ok).toBe(false);
    expect(result.problems.join(' ')).toContain('at least');
  });

  it('rejects a single repeated character', () => {
    expect(checkPasswordPolicy('aaaaaaaaaaaaaaaaaaaa').ok).toBe(false);
  });

  it('rejects common patterns even when long enough', () => {
    const result = checkPasswordPolicy('my-super-password-123');
    expect(result.ok).toBe(false);
  });

  it('rejects absurdly long input', () => {
    expect(checkPasswordPolicy('a'.repeat(300)).ok).toBe(false);
  });
});