import type { FastifyInstance } from 'fastify';
import { prisma } from '@televault/db';
import {
  classifyFile,
  CreateShareSchema,
  UnlockShareSchema,
  type FileCategory,
  type PublicShareInfoDto,
} from '@televault/shared';
import { getCookieSameSite, getEnv, requireJwtSecret } from '../config/env.js';
import { requireAuth, SHARE_COOKIE_PREFIX } from '../middleware/auth.js';
import {
  generateShareToken,
  hashPassword,
  signShareUnlockJwt,
  verifyPassword,
  verifyShareUnlockJwt,
} from '../security/vault.js';
import { streamFileRange } from '../services/range-stream.js';
import { serializeShareLink } from '../utils/serializers.js';
import { evaluateShareAccess } from '../utils/share-policy.js';

export async function shareRoutes(app: FastifyInstance): Promise<void> {
  // --- Authenticated share management ---
  app.get('/api/shares', { preHandler: [requireAuth] }, async (req, reply) => {
    const shares = await prisma.shareLink.findMany({
      where: { userId: req.userId, isRevoked: false },
      include: { file: { select: { name: true, sizeBytes: true, category: true } } },
      orderBy: { createdAt: 'desc' },
    });

    return reply.send({ shares: shares.map(serializeShareLink) });
  });

  app.post('/api/shares', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = CreateShareSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid share settings' });
    }

    const file = await prisma.file.findFirst({
      where: { id: parsed.data.fileId, userId: req.userId, trashedAt: null },
      select: { id: true, name: true, sizeBytes: true, category: true },
    });
    if (!file) {
      return reply.code(404).send({ error: 'File not found' });
    }

    const passwordHash = parsed.data.password
      ? await hashPassword(parsed.data.password)
      : null;

    const share = await prisma.shareLink.create({
      data: {
        token: generateShareToken(),
        userId: req.userId,
        fileId: file.id,
        passwordHash,
        expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
        maxDownloads: parsed.data.maxDownloads ?? null,
      },
      include: { file: { select: { name: true, sizeBytes: true, category: true } } },
    });

    return reply.code(201).send({ share: serializeShareLink(share) });
  });

  app.delete<{ Params: { id: string } }>(
    '/api/shares/:id',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const share = await prisma.shareLink.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!share) {
        return reply.code(404).send({ error: 'Share link not found' });
      }

      await prisma.shareLink.update({
        where: { id: share.id },
        data: { isRevoked: true },
      });

      return reply.send({ ok: true });
    },
  );

  // --- Public share endpoints ---
  async function checkShareUnlock(
    token: string,
    req: { cookies?: Record<string, string | undefined>; headers: Record<string, unknown>; query: unknown },
  ): Promise<boolean> {
    const cookieVal = req.cookies?.[`${SHARE_COOKIE_PREFIX}${token}`];
    const headerVal = typeof req.headers['x-share-unlock'] === 'string' ? req.headers['x-share-unlock'] : undefined;
    const queryObj = req.query as Record<string, unknown> | undefined;
    const queryVal = typeof queryObj?.unlock === 'string' ? queryObj.unlock : undefined;
    const candidate = cookieVal || headerVal || queryVal;
    if (!candidate) return false;
    return verifyShareUnlockJwt(candidate, token, requireJwtSecret(getEnv()));
  }

  app.get<{ Params: { token: string } }>('/api/public/shares/:token', async (req, reply) => {
    const share = await prisma.shareLink.findUnique({
      where: { token: req.params.token },
      include: { file: true },
    });
    if (!share || share.file.trashedAt !== null) {
      return reply.code(404).send({ error: 'Share link not found' });
    }

    const unlocked = await checkShareUnlock(share.token, req);
    const access = evaluateShareAccess(share, { hasValidUnlock: unlocked });
    const { previewType } = classifyFile(share.file.name, share.file.mimeType);

    return reply.send({
      token: share.token,
      fileName: share.file.name,
      mimeType: share.file.mimeType,
      category: share.file.category as FileCategory,
      previewType,
      sizeBytes: share.file.sizeBytes.toString(),
      requiresPassword: access.requiresPassword,
      unlocked: access.allowed,
      expired: access.expired,
      revoked: access.revoked,
      limitReached: access.limitReached,
      expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
    } satisfies PublicShareInfoDto);
  });

  app.post<{ Params: { token: string } }>(
    '/api/public/shares/:token/unlock',
    async (req, reply) => {
      const parsed = UnlockShareSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Password is required' });
      }

      const share = await prisma.shareLink.findUnique({
        where: { token: req.params.token },
        include: { file: { select: { trashedAt: true } } },
      });
      if (!share || share.file.trashedAt !== null) {
        return reply.code(404).send({ error: 'Share link not found' });
      }

      const baseCheck = evaluateShareAccess(share, { hasValidUnlock: true });
      if (!baseCheck.allowed) {
        return reply.code(410).send({ error: baseCheck.reason ?? 'Share unavailable' });
      }

      if (!share.passwordHash) {
        return reply.send({ ok: true });
      }

      const valid = await verifyPassword(parsed.data.password, share.passwordHash);
      if (!valid) {
        return reply.code(401).send({ error: 'Incorrect password' });
      }

      const env = getEnv();
      const unlockJwt = await signShareUnlockJwt(share.token, requireJwtSecret(env));
      reply.setCookie(`${SHARE_COOKIE_PREFIX}${share.token}`, unlockJwt, {
        httpOnly: true,
        sameSite: getCookieSameSite(env),
        secure: env.COOKIE_SECURE,
        path: '/',
        maxAge: 2 * 60 * 60,
      });

      return reply.send({ ok: true, unlockToken: unlockJwt });
    },
  );

  app.get<{ Params: { token: string } }>(
    '/api/public/shares/:token/stream',
    async (req, reply) => {
      const share = await prisma.shareLink.findUnique({
        where: { token: req.params.token },
        include: {
          file: {
            include: {
              parts: { orderBy: { partIndex: 'asc' } },
              storageChannel: true,
            },
          },
        },
      });
      if (!share || share.file.trashedAt !== null) {
        return reply.code(404).send({ error: 'Share link not found' });
      }

      const unlocked = await checkShareUnlock(share.token, req);
      const access = evaluateShareAccess(share, { hasValidUnlock: unlocked });
      if (!access.allowed) {
        return reply
          .code(access.requiresPassword && !unlocked ? 401 : 410)
          .send({ error: access.reason ?? 'Share unavailable' });
      }

      return streamFileRange({
        userId: share.userId,
        file: share.file,
        rangeHeader: req.headers.range,
        disposition: 'inline',
        req,
        reply,
      });
    },
  );

  app.get<{ Params: { token: string } }>(
    '/api/public/shares/:token/download',
    async (req, reply) => {
      const share = await prisma.shareLink.findUnique({
        where: { token: req.params.token },
        include: {
          file: {
            include: {
              parts: { orderBy: { partIndex: 'asc' } },
              storageChannel: true,
            },
          },
        },
      });
      if (!share || share.file.trashedAt !== null) {
        return reply.code(404).send({ error: 'Share link not found' });
      }

      const unlocked = await checkShareUnlock(share.token, req);
      const access = evaluateShareAccess(share, { hasValidUnlock: unlocked });
      if (!access.allowed) {
        return reply
          .code(access.requiresPassword && !unlocked ? 401 : 410)
          .send({ error: access.reason ?? 'Share unavailable' });
      }

      // Count full downloads (ignore byte-range follow-up probes after byte 0)
      if (!req.headers.range || req.headers.range.startsWith('bytes=0-')) {
        await prisma.shareLink.update({
          where: { id: share.id },
          data: { downloadCount: { increment: 1 } },
        });
      }

      return streamFileRange({
        userId: share.userId,
        file: share.file,
        rangeHeader: req.headers.range,
        disposition: 'attachment',
        req,
        reply,
      });
    },
  );
}
