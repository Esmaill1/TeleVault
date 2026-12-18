import type { FastifyReply, FastifyRequest } from 'fastify';
import { getEnv, requireJwtSecret } from '../config/env.js';
import { verifyAuthJwt } from '../security/vault.js';

export const SESSION_COOKIE_NAME = 'tv_session';
export const SHARE_COOKIE_PREFIX = 'tv_share_';

declare module 'fastify' {
  interface FastifyRequest {
    userId: string;
  }
}

export function extractAuthToken(req: FastifyRequest): string | null {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (cookieToken) return cookieToken;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }

  const queryToken = (req.query as Record<string, unknown> | undefined)?.token;
  if (typeof queryToken === 'string' && queryToken.trim().length > 0) {
    return queryToken.trim();
  }

  return null;
}

export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = extractAuthToken(req);
  if (!token) {
    reply.code(401).send({ error: 'Authentication required' });
    return;
  }

  try {
    const secret = requireJwtSecret(getEnv());
    const { userId } = await verifyAuthJwt(token, secret);
    req.userId = userId;
  } catch {
    reply.code(401).send({ error: 'Invalid or expired session' });
  }
}
