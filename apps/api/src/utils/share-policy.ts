export interface SharePolicyInput {
  isRevoked: boolean;
  expiresAt: Date | null;
  maxDownloads: number | null;
  downloadCount: number;
  passwordHash: string | null;
}

export interface ShareAccessResult {
  allowed: boolean;
  revoked: boolean;
  expired: boolean;
  limitReached: boolean;
  requiresPassword: boolean;
  reason?: string;
}

export function evaluateShareAccess(
  share: SharePolicyInput,
  options: { now?: Date; hasValidUnlock?: boolean } = {},
): ShareAccessResult {
  const now = options.now ?? new Date();
  const revoked = share.isRevoked;
  const expired = share.expiresAt !== null && share.expiresAt.getTime() <= now.getTime();
  const limitReached = share.maxDownloads !== null && share.downloadCount >= share.maxDownloads;
  const requiresPassword = Boolean(share.passwordHash);

  if (revoked) {
    return {
      allowed: false,
      revoked: true,
      expired,
      limitReached,
      requiresPassword,
      reason: 'Share link has been revoked',
    };
  }
  if (expired) {
    return {
      allowed: false,
      revoked: false,
      expired: true,
      limitReached,
      requiresPassword,
      reason: 'Share link has expired',
    };
  }
  if (limitReached) {
    return {
      allowed: false,
      revoked: false,
      expired: false,
      limitReached: true,
      requiresPassword,
      reason: 'Download limit reached',
    };
  }
  if (requiresPassword && !options.hasValidUnlock) {
    return {
      allowed: false,
      revoked: false,
      expired: false,
      limitReached: false,
      requiresPassword: true,
      reason: 'Password required',
    };
  }

  return {
    allowed: true,
    revoked: false,
    expired: false,
    limitReached: false,
    requiresPassword,
  };
}
