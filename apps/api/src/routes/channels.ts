import type { FastifyInstance } from 'fastify';
import { prisma } from '@televault/db';
import {
  CreateChannelSchema,
  SelectChannelSchema,
  type TelegramDialogChannelDto,
} from '@televault/shared';
import { requireAuth } from '../middleware/auth.js';
import { telegramPool } from '../telegram/client-pool.js';
import { buildInputPeerChannel, formatTelegramError } from '../telegram/peer-helpers.js';
import { serializeChannel } from '../utils/serializers.js';

async function attachBotsToNewChannel(
  userId: string,
  channelRecord: { id: string; telegramChannelId: bigint; accessHash: string },
): Promise<void> {
  const bots = await prisma.botWorker.findMany({
    where: { userId, isActive: true },
  });
  if (bots.length === 0) return;

  const userClient = await telegramPool.getUserClient(userId);
  for (const bot of bots) {
    try {
      const botClient = await telegramPool.getBotClient(bot.id);
      const botAccessHash = await telegramPool.promoteAndResolveBotChannel(
        userClient,
        botClient,
        channelRecord,
        bot.username,
      );
      await prisma.botChannelAccess.upsert({
        where: {
          botWorkerId_storageChannelId: {
            botWorkerId: bot.id,
            storageChannelId: channelRecord.id,
          },
        },
        create: {
          botWorkerId: bot.id,
          storageChannelId: channelRecord.id,
          botAccessHash,
        },
        update: { botAccessHash },
      });
    } catch {
      // Non-fatal: user client fallback stays available for this channel
    }
  }
}

export async function channelRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { discover?: string } }>(
    '/api/channels',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const channels = await prisma.storageChannel.findMany({
        where: { userId: req.userId },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      });

      let discovered: TelegramDialogChannelDto[] | undefined;

      if (req.query.discover === 'true') {
        try {
          const userClient = await telegramPool.getUserClient(req.userId);
          const linkedIds = new Set(channels.map((c) => c.telegramChannelId.toString()));
          discovered = [];

          for await (const dialog of userClient.iterDialogs({ limit: 150 })) {
            if (dialog.peer.type !== 'chat') continue;
            const chat = dialog.peer;
            if (chat.raw._ !== 'channel') continue;
            if (!chat.isCreator && !chat.isAdmin) continue;
            if (!chat.raw.accessHash) continue;

            const bareId = chat.raw.id.toString();
            discovered.push({
              telegramChannelId: bareId,
              accessHash: chat.raw.accessHash.toString(),
              title: chat.title || 'Untitled Channel',
              username: chat.username,
              isCreator: chat.isCreator,
              alreadyLinked: linkedIds.has(bareId),
            });
          }
        } catch (err) {
          return reply.code(502).send({ error: formatTelegramError(err) });
        }
      }

      return reply.send({
        channels: channels.map(serializeChannel),
        discovered,
      });
    },
  );

  app.post('/api/channels/create', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = CreateChannelSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid channel input' });
    }

    try {
      const userClient = await telegramPool.getUserClient(req.userId);
      const created = await userClient.createChannel({
        title: parsed.data.title,
        description: parsed.data.about,
      });

      if (created.raw._ !== 'channel' || !created.raw.accessHash) {
        return reply.code(502).send({ error: 'Telegram did not return channel credentials' });
      }

      const telegramChannelId = BigInt(created.raw.id);
      const accessHash = created.raw.accessHash.toString();

      const channel = await prisma.$transaction(async (tx) => {
        await tx.storageChannel.updateMany({
          where: { userId: req.userId },
          data: { isDefault: false },
        });
        return tx.storageChannel.create({
          data: {
            userId: req.userId,
            telegramChannelId,
            accessHash,
            title: created.title || parsed.data.title,
            isDefault: true,
          },
        });
      });

      await attachBotsToNewChannel(req.userId, channel);

      return reply.code(201).send({ channel: serializeChannel(channel) });
    } catch (err) {
      return reply.code(400).send({ error: formatTelegramError(err) });
    }
  });

  app.post('/api/channels/select', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = SelectChannelSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid channel data' });
    }

    try {
      const userClient = await telegramPool.getUserClient(req.userId);
      const peer = buildInputPeerChannel(parsed.data.telegramChannelId, parsed.data.accessHash);
      const chat = await userClient.getChat(peer);
      if (!chat.isCreator && !chat.isAdmin) {
        return reply.code(403).send({
          error: 'You must be an administrator or owner of the selected Telegram channel',
        });
      }

      const telegramChannelId = BigInt(parsed.data.telegramChannelId);

      const channel = await prisma.$transaction(async (tx) => {
        if (parsed.data.setAsDefault) {
          await tx.storageChannel.updateMany({
            where: { userId: req.userId },
            data: { isDefault: false },
          });
        }
        return tx.storageChannel.upsert({
          where: {
            userId_telegramChannelId: {
              userId: req.userId,
              telegramChannelId,
            },
          },
          create: {
            userId: req.userId,
            telegramChannelId,
            accessHash: parsed.data.accessHash,
            title: chat.title || parsed.data.title,
            isDefault: parsed.data.setAsDefault,
          },
          update: {
            accessHash: parsed.data.accessHash,
            title: chat.title || parsed.data.title,
            ...(parsed.data.setAsDefault ? { isDefault: true } : {}),
          },
        });
      });

      await attachBotsToNewChannel(req.userId, channel);

      return reply.send({ channel: serializeChannel(channel) });
    } catch (err) {
      return reply.code(400).send({ error: formatTelegramError(err) });
    }
  });

  app.patch<{ Params: { id: string } }>(
    '/api/channels/:id/default',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const target = await prisma.storageChannel.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!target) {
        return reply.code(404).send({ error: 'Storage channel not found' });
      }

      const updated = await prisma.$transaction(async (tx) => {
        await tx.storageChannel.updateMany({
          where: { userId: req.userId },
          data: { isDefault: false },
        });
        return tx.storageChannel.update({
          where: { id: target.id },
          data: { isDefault: true },
        });
      });

      return reply.send({ channel: serializeChannel(updated) });
    },
  );
}
