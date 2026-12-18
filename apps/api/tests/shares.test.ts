import { describe, expect, it } from 'vitest';
import { evaluateShareAccess } from '../src/utils/share-policy.js';

describe('evaluateShareAccess', () => {
  const baseShare = {
    isRevoked: false,
    expiresAt: null,
    maxDownloads: null,
    downloadCount: 0,
    passwordHash: null,
  };

  it('allows open active share links', () => {
    expect(evaluateShareAccess(baseShare)).toMatchObject({ allowed: true });
  });

  it('blocks revoked, expired, and download-capped links', () => {
    expect(evaluateShareAccess({ ...baseShare, isRevoked: true })).toMatchObject({
      allowed: false,
      revoked: true,
    });

    const past = new Date(Date.now() - 60_000);
    expect(evaluateShareAccess({ ...baseShare, expiresAt: past })).toMatchObject({
      allowed: false,
      expired: true,
    });

    expect(
      evaluateShareAccess({ ...baseShare, maxDownloads: 3, downloadCount: 3 }),
    ).toMatchObject({
      allowed: false,
      limitReached: true,
    });
  });

  it('requires unlock cookie when password-protected', () => {
    const protectedShare = { ...baseShare, passwordHash: '$2b$10$hash' };
    expect(evaluateShareAccess(protectedShare, { hasValidUnlock: false })).toMatchObject({
      allowed: false,
      requiresPassword: true,
    });
    expect(evaluateShareAccess(protectedShare, { hasValidUnlock: true })).toMatchObject({
      allowed: true,
      requiresPassword: true,
    });
  });
});
