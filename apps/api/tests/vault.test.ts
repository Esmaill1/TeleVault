import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  signAuthJwt,
  signShareUnlockJwt,
  verifyAuthJwt,
  verifyShareUnlockJwt,
} from '../src/security/vault.js';

describe('vault security helpers', () => {
  const keyHex = crypto.randomBytes(32).toString('hex');
  const jwtSecret = 'super-secret-jwt-key-at-least-32-bytes';

  it('encrypts and decrypts secrets using AES-256-GCM with unique IVs', () => {
    const plaintext = 'mtproto-session-string-payload-12345';
    const enc1 = encryptSecret(plaintext, keyHex);
    const enc2 = encryptSecret(plaintext, keyHex);

    expect(enc1).not.toBe(enc2);
    expect(enc1.startsWith('v1:')).toBe(true);
    expect(decryptSecret(enc1, keyHex)).toBe(plaintext);
    expect(decryptSecret(enc2, keyHex)).toBe(plaintext);
  });

  it('rejects tampered ciphertexts or auth tags', () => {
    const enc = encryptSecret('secret-token', keyHex);
    const parts = enc.split(':');
    // Flip a hex char inside the ciphertext
    const badCipher = parts[3].slice(0, -1) + (parts[3].endsWith('a') ? 'b' : 'a');
    const tampered = [parts[0], parts[1], parts[2], badCipher].join(':');

    expect(() => decryptSecret(tampered, keyHex)).toThrow();
    expect(() => decryptSecret(enc, crypto.randomBytes(32).toString('hex'))).toThrow();
  });

  it('signs and verifies auth JWTs and share unlock tokens', async () => {
    const authToken = await signAuthJwt('user_abc123', jwtSecret);
    const verified = await verifyAuthJwt(authToken, jwtSecret);
    expect(verified.userId).toBe('user_abc123');

    await expect(verifyAuthJwt(authToken, 'wrong-secret-wrong-secret-123456')).rejects.toThrow();

    const shareJwt = await signShareUnlockJwt('share_tok_1', jwtSecret);
    expect(await verifyShareUnlockJwt(shareJwt, 'share_tok_1', jwtSecret)).toBe(true);
    expect(await verifyShareUnlockJwt(shareJwt, 'share_tok_2', jwtSecret)).toBe(false);
    // Auth token cannot impersonate a share unlock token
    expect(await verifyShareUnlockJwt(authToken, 'user_abc123', jwtSecret)).toBe(false);
  });
});
