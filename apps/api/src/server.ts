import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { prisma } from '@televault/db';
import { getEnv } from './config/env.js';
import { authRoutes } from './routes/auth.js';
import { botRoutes } from './routes/bots.js';
import { channelRoutes } from './routes/channels.js';
import { driveRoutes } from './routes/drive.js';
import { googleDriveRoutes } from './routes/google-drive.js';
import { shareRoutes } from './routes/shares.js';
import { tagRoutes } from './routes/tags.js';
import { uploadRoutes } from './routes/uploads.js';
import { telegramPool } from './telegram/client-pool.js';

export async function buildServer() {
  const env = getEnv();
  const app = Fastify({
    logger: {
      level: env.NODE_ENV === 'production' ? 'info' : 'warn',
    },
    bodyLimit: 16 * 1024 * 1024,
  });

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  await app.register(cors, {
    origin: allowedOrigins.length > 0 ? allowedOrigins : true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Range', 'X-Share-Unlock'],
    exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length', 'Content-Disposition'],
  });

  await app.register(cookie);

  // Raw binary parser for chunked uploads
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer' },
    (_req, body, done) => {
      done(null, body);
    },
  );

  app.get('/api/health', async (_req, reply) => {
    let dbOk = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }
    return reply.send({
      status: dbOk ? 'ok' : 'degraded',
      db: dbOk,
      timestamp: new Date().toISOString(),
    });
  });

  await app.register(authRoutes);
  await app.register(channelRoutes);
  await app.register(botRoutes);
  await app.register(uploadRoutes);
  await app.register(driveRoutes);
  await app.register(googleDriveRoutes);
  await app.register(tagRoutes);
  await app.register(shareRoutes);

  app.setErrorHandler((err, _req, reply) => {
    if (reply.sent) return;
    const statusCode =
      typeof (err as { statusCode?: number }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Internal server error';
    reply.code(statusCode).send({ error: message });
  });

  return app;
}

async function main() {
  const env = getEnv();
  const app = await buildServer();

  const shutdown = async () => {
    await app.close().catch(() => {});
    await telegramPool.shutdown().catch(() => {});
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await app.listen({ port: env.API_PORT, host: env.API_HOST });
  console.log(`TeleVault API listening on http://${env.API_HOST}:${env.API_PORT}`);
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '');

if (isEntrypoint) {
  void main().catch((err) => {
    console.error('Failed to start TeleVault API:', err);
    process.exit(1);
  });
}
