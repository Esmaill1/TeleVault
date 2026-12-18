import type { FastifyInstance } from 'fastify';
import { prisma } from '@televault/db';
import { AddBotWorkerSchema } from '@televault/shared';
import { getEnv, requireMasterKey } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { encryptSecret } from '../security/vault.js';
import { telegramPool } from '../telegram/client-pool.js';
import { formatTelegramError } from '../telegram/peer-helpers.js';
import { serializeBot } from '../utils/serializers.js';

export async function botRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/bots', { preHandler: [requireAuth] }, async (req, reply) => {
    const bots = await prisma.botWorker.findMany({
      where: { userId: req.userId },
      include: { _count: { select: { channelAccess: true } } },
      orderBy: { createdAt: 'asc' },
    });

    return reply.send({ bots: bots.map(serializeBot) });
  });

  app.post('/api/bots', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = AddBotWorkerSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid bot token' });
    }

    const channels = await prisma.storageChannel.findMany({
      where: {
        userId: req.userId,
        ...(parsed.data.storageChannelId ? { id: parsed.data.storageChannelId } : {}),
      },
    });
    if (channels.length === 0) {
      return reply.code(400).send({
        error: 'Configure a storage channel before adding bot workers',
      });
    }

    // Use live updates during onboarding so fallback channel handshake captures channel entity cleanly
    const botClient = telegramPool.createEphemeralClient({ disableUpdates: false });
    const masterKey = requireMasterKey(getEnv());

    try {
      const botMe = await botClient.start({ botToken: parsed.data.token });
      if (!botMe.username) {
        return reply.code(400).send({ error: 'Bot account must have a public @username' });
      }

      const botSessionStr = await botClient.exportSession();
      const userClient = await telegramPool.getUserClient(req.userId);

      const botWorker = await prisma.botWorker.upsert({
        where: {
          userId_botUserId: {
            userId: req.userId,
            botUserId: BigInt(botMe.id),
          },
        },
        create: {
          userId: req.userId,
          botUserId: BigInt(botMe.id),
          username: botMe.username,
          encryptedToken: encryptSecret(parsed.data.token, masterKey),
          encryptedSess: encryptSecret(botSessionStr, masterKey),
          isActive: true,
        },
        update: {
          username: botMe.username,
          encryptedToken: encryptSecret(parsed.data.token, masterKey),
          encryptedSess: encryptSecret(botSessionStr, masterKey),
          isActive: true,
          floodWaitUntil: null,
        },
      });

      const resolvedChannels: string[] = [];
      for (const ch of channels) {
        const botAccessHash = await telegramPool.promoteAndResolveBotChannel(
          userClient,
          botClient,
          ch,
          botMe.username,
        );

        await prisma.botChannelAccess.upsert({
          where: {
            botWorkerId_storageChannelId: {
              botWorkerId: botWorker.id,
              storageChannelId: ch.id,
            },
          },
          create: {
            botWorkerId: botWorker.id,
            storageChannelId: ch.id,
            botAccessHash,
          },
          update: { botAccessHash },
        });
        resolvedChannels.push(ch.id);
      }

      await telegramPool.evictBot(botWorker.id);

      const fullBot = await prisma.botWorker.findUniqueOrThrow({
        where: { id: botWorker.id },
        include: { _count: { select: { channelAccess: true } } },
      });

      return reply.code(201).send({
        bot: serializeBot(fullBot),
        linkedChannels: resolvedChannels.length,
      });
    } catch (err) {
      return reply.code(400).send({ error: formatTelegramError(err) });
    } finally {
      await botClient.destroy().catch(() => {});
    }
  });

  app.delete<{ Params: { id: string } }>(
    '/api/bots/:id',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const bot = await prisma.botWorker.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!bot) {
        return reply.code(404).send({ error: 'Bot worker not found' });
      }

      await telegramPool.evictBot(bot.id);
      await prisma.botWorker.delete({ where: { id: bot.id } });
      return reply.send({ ok: true });
    },
  );
}
