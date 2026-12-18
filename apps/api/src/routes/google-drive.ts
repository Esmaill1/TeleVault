import type { FastifyInstance } from 'fastify';
import { prisma } from '@televault/db';
import {
  GoogleAuthUrlSchema,
  StartGoogleTransferSchema,
  type GoogleStatusDto,
} from '@televault/shared';
import {
  getEnv,
  getGoogleOAuthConfig,
  requireJwtSecret,
  requireMasterKey,
} from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import {
  encryptSecret,
  signGoogleOAuthState,
  verifyGoogleOAuthState,
} from '../security/vault.js';
import {
  buildGoogleAuthUrl,
  exchangeGoogleCode,
  getValidGoogleAccessToken,
  listGoogleDriveFiles,
} from '../services/google-drive.js';
import { isAllowedReturnOrigin } from '../services/google-drive-utils.js';
import {
  cancelGoogleTransferJob,
  serializeTransferJob,
  startGoogleTransferJob,
} from '../services/google-transfer.js';

function appendRedirectParam(baseUrl: string, key: string, value: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set(key, value);
  return url.toString();
}

export async function googleDriveRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/integrations/google/status', { preHandler: [requireAuth] }, async (_req, reply) => {
    const env = getEnv();
    const cfg = getGoogleOAuthConfig(env);
    const account = await prisma.googleDriveAccount.findUnique({
      where: { userId: _req.userId },
      select: { email: true },
    });

    const callbackUrl =
      cfg?.redirectUri ?? `http://localhost:${env.API_PORT}/api/integrations/google/callback`;

    return reply.send({
      configured: Boolean(cfg),
      connected: Boolean(account),
      email: account?.email ?? null,
      callbackUrl,
    } satisfies GoogleStatusDto);
  });

  app.post('/api/integrations/google/auth-url', { preHandler: [requireAuth] }, async (req, reply) => {
    const env = getEnv();
    const cfg = getGoogleOAuthConfig(env);
    if (!cfg) {
      return reply.code(400).send({
        error: 'Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the API.',
      });
    }

    const parsed = GoogleAuthUrlSchema.safeParse(req.body ?? {});
    const defaultOrigin = env.CORS_ORIGIN.split(',')[0]?.trim() || 'http://localhost:3000';
    const defaultReturn = `${defaultOrigin.replace(/\/+$/, '')}/import`;
    const candidateReturn = parsed.success && parsed.data.returnTo ? parsed.data.returnTo : defaultReturn;
    const returnTo = isAllowedReturnOrigin(candidateReturn, env.CORS_ORIGIN)
      ? candidateReturn
      : defaultReturn;

    const state = await signGoogleOAuthState(
      { userId: req.userId, returnTo },
      requireJwtSecret(env),
    );

    const url = buildGoogleAuthUrl(state);
    return reply.send({ url });
  });

  app.get<{
    Querystring: { code?: string; state?: string; error?: string };
  }>('/api/integrations/google/callback', async (req, reply) => {
    const env = getEnv();
    const defaultOrigin = env.CORS_ORIGIN.split(',')[0]?.trim() || 'http://localhost:3000';
    let returnTo = `${defaultOrigin.replace(/\/+$/, '')}/import`;

    if (req.query.state) {
      try {
        const verified = await verifyGoogleOAuthState(req.query.state, requireJwtSecret(env));
        if (isAllowedReturnOrigin(verified.returnTo, env.CORS_ORIGIN)) {
          returnTo = verified.returnTo;
        }

        if (req.query.error) {
          return reply.redirect(appendRedirectParam(returnTo, 'google_error', req.query.error));
        }
        if (!req.query.code) {
          return reply.redirect(appendRedirectParam(returnTo, 'google_error', 'missing_code'));
        }

        const tokens = await exchangeGoogleCode(req.query.code);
        const masterKey = requireMasterKey(env);

        await prisma.googleDriveAccount.upsert({
          where: { userId: verified.userId },
          create: {
            userId: verified.userId,
            email: tokens.email,
            encryptedAccessToken: encryptSecret(tokens.accessToken, masterKey),
            encryptedRefreshToken: encryptSecret(tokens.refreshToken, masterKey),
            tokenExpiresAt: tokens.expiresAt,
          },
          update: {
            email: tokens.email,
            encryptedAccessToken: encryptSecret(tokens.accessToken, masterKey),
            encryptedRefreshToken: encryptSecret(tokens.refreshToken, masterKey),
            tokenExpiresAt: tokens.expiresAt,
          },
        });

        return reply.redirect(appendRedirectParam(returnTo, 'google', 'connected'));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'oauth_failed';
        return reply.redirect(appendRedirectParam(returnTo, 'google_error', msg));
      }
    }

    return reply.redirect(appendRedirectParam(returnTo, 'google_error', 'missing_state'));
  });

  app.delete(
    '/api/integrations/google/disconnect',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      await prisma.googleDriveAccount.deleteMany({ where: { userId: req.userId } });
      return reply.send({ ok: true });
    },
  );

  app.get<{
    Querystring: { folderId?: string; q?: string; pageToken?: string };
  }>('/api/integrations/google/files', { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      const accessToken = await getValidGoogleAccessToken(req.userId);
      const data = await listGoogleDriveFiles(accessToken, {
        folderId: req.query.folderId,
        q: req.query.q,
        pageToken: req.query.pageToken,
      });
      return reply.send(data);
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Failed to list Google Drive files',
      });
    }
  });

  app.post('/api/integrations/google/transfers', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = StartGoogleTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid transfer request',
      });
    }

    try {
      const job = await startGoogleTransferJob(req.userId, parsed.data);
      return reply.code(202).send({ job });
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Failed to start transfer job',
      });
    }
  });

  app.get('/api/integrations/google/transfers', { preHandler: [requireAuth] }, async (req, reply) => {
    const jobs = await prisma.transferJob.findMany({
      where: { userId: req.userId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });

    return reply.send({ jobs: jobs.map(serializeTransferJob) });
  });

  app.get<{ Params: { id: string } }>(
    '/api/integrations/google/transfers/:id',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const job = await prisma.transferJob.findFirst({
        where: { id: req.params.id, userId: req.userId },
        include: { items: { orderBy: { createdAt: 'asc' } } },
      });
      if (!job) {
        return reply.code(404).send({ error: 'Transfer job not found' });
      }
      return reply.send({ job: serializeTransferJob(job) });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/integrations/google/transfers/:id/cancel',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      try {
        await cancelGoogleTransferJob(req.userId, req.params.id);
        return reply.send({ ok: true });
      } catch (err) {
        return reply.code(404).send({
          error: err instanceof Error ? err.message : 'Transfer job not found',
        });
      }
    },
  );
}
