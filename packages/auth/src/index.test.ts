import { describe, expect, it } from 'vitest';
import {
  hashPassword,
  needsRehash,
  validatePasswordPolicy,
  verifyPassword,
} from './index.js';

describe('validatePasswordPolicy', () => {
  it('rejects a password shorter than 12 characters', () => {
    expect(validatePasswordPolicy('short-pass', 'owner@example.com')).toBe(
      'password must be at least 12 characters',
    );
  });

  it('rejects a password equal to the email local part', () => {
    expect(validatePasswordPolicy('ownerberrydisco', 'ownerberrydisco@example.com')).toBe(
      'password must not equal the email local part',
    );
  });

  it('rejects the common-password list case-insensitively', () => {
    expect(validatePasswordPolicy('123456789012', 'owner@example.com')).toBe(
      'password is too common',
    );
  });

  it('accepts a long password that is none of those', () => {
    expect(validatePasswordPolicy('correct horse battery staple', 'owner@example.com')).toBeNull();
  });
});

describe('hashPassword / verifyPassword', () => {
  it('produces an Argon2id hash that does not contain the password', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).toContain('m=19456,t=2,p=1');
    expect(hash).not.toContain('correct horse');
  });

  it('verifies the right password and refuses the wrong one', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(await verifyPassword(hash, 'correct horse battery staple')).toBe(true);
    expect(await verifyPassword(hash, 'correct horse battery stapl3')).toBe(false);
  });

  it('answers false, not a throw, for a corrupt hash', async () => {
    await expect(verifyPassword('not-a-hash', 'whatever-goes-here')).resolves.toBe(false);
  });
});

describe('needsRehash', () => {
  it('accepts a hash produced with the current parameters', async () => {
    expect(needsRehash(await hashPassword('correct horse battery staple'))).toBe(false);
  });

  it('flags a legacy or foreign hash', () => {
    expect(needsRehash('$argon2i$v=19$m=4096,t=1,p=1$c2FsdA$aGFzaA')).toBe(true);
    expect(needsRehash('$argon2id$v=19$m=65536,t=3,p=1$c2FsdA$aGFzaA')).toBe(true);
  });
});
