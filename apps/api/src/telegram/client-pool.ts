import {
  FileLocation,
  MemoryStorage,
  TelegramClient,
  Long,
  tl,
  type FileDownloadLocation,
} from '@mtcute/node';
import { prisma } from '@televault/db';
import { getEnv, requireMasterKey, requireTelegramCreds } from '../config/env.js';
import { decryptSecret, encryptSecret } from '../security/vault.js';
import { buildInputPeerChannel } from './peer-helpers.js';

interface PooledEntry {
  client: TelegramClient;
  lastUsedAt: number;
  inFlight: number;
  destroyed: boolean;
}

export interface TransferWorkerHandle {
  client: TelegramClient;
  peer: tl.RawInputPeerChannel;
  kind: 'bot' | 'user';
  botWorkerId?: string;
  release: () => void;
}

interface CachedLocation {
  location: FileDownloadLocation;
  expiresAt: number;
}

const CLIENT_IDLE_TTL_MS = 15 * 60 * 1000;
const LOCATION_CACHE_TTL_MS = 20 * 60 * 1000;
const LOCATION_CACHE_MAX_ITEMS = 2000;

export class FileLocationCache {
  private readonly cache = new Map<string, CachedLocation>();

  private key(channelId: string, messageId: number): string {
    return `${channelId}:${messageId}`;
  }

  get(channelId: string, messageId: number): FileDownloadLocation | null {
    const k = this.key(channelId, messageId);
    const entry = this.cache.get(k);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(k);
      return null;
    }
    // Refresh LRU order
    this.cache.delete(k);
    this.cache.set(k, entry);
    return entry.location;
  }

  set(channelId: string, messageId: number, location: FileDownloadLocation): void {
    const k = this.key(channelId, messageId);
    if (this.cache.size >= LOCATION_CACHE_MAX_ITEMS && !this.cache.has(k)) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(k, {
      location,
      expiresAt: Date.now() + LOCATION_CACHE_TTL_MS,
    });
  }

  invalidate(channelId: string, messageId: number): void {
    this.cache.delete(this.key(channelId, messageId));
  }
}

export class TelegramClientPool {
  private readonly userClients = new Map<string, PooledEntry>();
  private readonly botClients = new Map<string, PooledEntry>();
  private readonly userLocks = new Map<string, Promise<TelegramClient>>();
  private readonly botLocks = new Map<string, Promise<TelegramClient>>();
  readonly locationCache = new FileLocationCache();
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.cleanupTimer = setInterval(() => {
      void this.evictIdle();
    }, 60 * 1000);
    this.cleanupTimer.unref();
  }

  createEphemeralClient(options?: { disableUpdates?: boolean }): TelegramClient {
    const { apiId, apiHash } = requireTelegramCreds(getEnv());
    return new TelegramClient({
      apiId,
      apiHash,
      storage: new MemoryStorage(),
      disableUpdates: options?.disableUpdates ?? false,
    });
  }

  async getUserClient(userId: string): Promise<TelegramClient> {
    const existing = this.userClients.get(userId);
    if (existing && !existing.destroyed) {
      existing.lastUsedAt = Date.now();
      return existing.client;
    }

    const inflight = this.userLocks.get(userId);
    if (inflight) return inflight;

    const promise = (async () => {
      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        throw new Error('User not found');
      }

      const masterKey = requireMasterKey(getEnv());
      const sessionStr = decryptSecret(user.encryptedSession, masterKey);
      const client = this.createEphemeralClient({ disableUpdates: true });

      try {
        await client.start({ session: sessionStr });
      } catch (err) {
        await client.destroy().catch(() => {});
        throw err;
      }

      this.userClients.set(userId, {
        client,
        lastUsedAt: Date.now(),
        inFlight: 0,
        destroyed: false,
      });
      return client;
    })();

    this.userLocks.set(userId, promise);
    try {
      return await promise;
    } finally {
      this.userLocks.delete(userId);
    }
  }

  async getBotClient(botWorkerId: string): Promise<TelegramClient> {
    const existing = this.botClients.get(botWorkerId);
    if (existing && !existing.destroyed) {
      existing.lastUsedAt = Date.now();
      return existing.client;
    }

    const inflight = this.botLocks.get(botWorkerId);
    if (inflight) return inflight;

    const promise = (async () => {
      const bot = await prisma.botWorker.findUnique({ where: { id: botWorkerId } });
      if (!bot || !bot.isActive) {
        throw new Error('Bot worker unavailable');
      }

      const masterKey = requireMasterKey(getEnv());
      const botToken = decryptSecret(bot.encryptedToken, masterKey);
      const cachedSess = bot.encryptedSess ? decryptSecret(bot.encryptedSess, masterKey) : undefined;
      const client = this.createEphemeralClient({ disableUpdates: true });

      try {
        if (cachedSess) {
          try {
            await client.start({ session: cachedSess });
          } catch {
            await client.start({ botToken });
            const exported = await client.exportSession();
            await prisma.botWorker.update({
              where: { id: botWorkerId },
              data: { encryptedSess: encryptSecret(exported, masterKey) },
            });
          }
        } else {
          await client.start({ botToken });
          const exported = await client.exportSession();
          await prisma.botWorker.update({
            where: { id: botWorkerId },
            data: { encryptedSess: encryptSecret(exported, masterKey) },
          });
        }
      } catch (err) {
        await client.destroy().catch(() => {});
        throw err;
      }

      this.botClients.set(botWorkerId, {
        client,
        lastUsedAt: Date.now(),
        inFlight: 0,
        destroyed: false,
      });
      return client;
    })();

    this.botLocks.set(botWorkerId, promise);
    try {
      return await promise;
    } finally {
      this.botLocks.delete(botWorkerId);
    }
  }

  /**
   * Acquires the least-busy active Bot Worker with access to `storageChannelId`,
   * skipping flood-waited bots and falling back cleanly to the user's MTProto session.
   */
  async acquireTransferWorker(
    userId: string,
    storageChannelId: string,
    options?: { preferUser?: boolean },
  ): Promise<TransferWorkerHandle> {
    const channel = await prisma.storageChannel.findFirst({
      where: { id: storageChannelId, userId },
    });
    if (!channel) {
      throw new Error('Storage channel not found');
    }

    if (!options?.preferUser) {
      const now = new Date();
      const candidates = await prisma.botChannelAccess.findMany({
        where: {
          storageChannelId: channel.id,
          botWorker: {
            userId,
            isActive: true,
            OR: [{ floodWaitUntil: null }, { floodWaitUntil: { lte: now } }],
          },
        },
        include: { botWorker: true },
        orderBy: { botWorker: { lastUsedAt: 'asc' } },
      });

      if (candidates.length > 0) {
        // Pick candidate with fewest active in-flight operations, tie-broken by oldest lastUsedAt
        const sorted = [...candidates].sort((a, b) => {
          const aBusy = this.botClients.get(a.botWorkerId)?.inFlight ?? 0;
          const bBusy = this.botClients.get(b.botWorkerId)?.inFlight ?? 0;
          return aBusy - bBusy;
        });

        for (const chosen of sorted) {
          try {
            const client = await this.getBotClient(chosen.botWorkerId);
            const entry = this.botClients.get(chosen.botWorkerId);
            if (entry) {
              entry.inFlight += 1;
              entry.lastUsedAt = Date.now();
            }

            void prisma.botWorker
              .update({
                where: { id: chosen.botWorkerId },
                data: { lastUsedAt: new Date() },
              })
              .catch(() => {});

            return {
              client,
              peer: buildInputPeerChannel(channel.telegramChannelId, chosen.botAccessHash),
              kind: 'bot',
              botWorkerId: chosen.botWorkerId,
              release: () => {
                const current = this.botClients.get(chosen.botWorkerId);
                if (current && current.inFlight > 0) {
                  current.inFlight -= 1;
                  current.lastUsedAt = Date.now();
                }
              },
            };
          } catch {
            // Try next bot worker or fall back to user client
          }
        }
      }
    }

    const userClient = await this.getUserClient(userId);
    const entry = this.userClients.get(userId);
    if (entry) {
      entry.inFlight += 1;
      entry.lastUsedAt = Date.now();
    }

    return {
      client: userClient,
      peer: buildInputPeerChannel(channel.telegramChannelId, channel.accessHash),
      kind: 'user',
      release: () => {
        const current = this.userClients.get(userId);
        if (current && current.inFlight > 0) {
          current.inFlight -= 1;
          current.lastUsedAt = Date.now();
        }
      },
    };
  }

  async reportFloodWait(botWorkerId: string, waitSeconds: number): Promise<void> {
    const until = new Date(Date.now() + Math.max(waitSeconds, 5) * 1000);
    await prisma.botWorker
      .update({
        where: { id: botWorkerId },
        data: { floodWaitUntil: until },
      })
      .catch(() => {});
  }

  /**
   * Resolves a Telegram message's downloadable media location, using the 20-min LRU cache
   * or refreshing via `getMessages` when expired/missing.
   */
  async resolveMessageMedia(
    handle: Pick<TransferWorkerHandle, 'client' | 'peer'>,
    telegramChannelId: string,
    messageId: number,
    forceRefresh = false,
  ): Promise<FileDownloadLocation> {
    if (!forceRefresh) {
      const cached = this.locationCache.get(telegramChannelId, messageId);
      if (cached) return cached;
    } else {
      this.locationCache.invalidate(telegramChannelId, messageId);
    }

    const [msg] = await handle.client.getMessages(handle.peer, [messageId]);
    if (!msg || !msg.media) {
      throw new Error(
        `Telegram message #${messageId} is missing or has no media in the storage channel`,
      );
    }

    if (!(msg.media instanceof FileLocation)) {
      throw new Error(`Telegram message #${messageId} media type is not downloadable`);
    }

    this.locationCache.set(telegramChannelId, messageId, msg.media);
    return msg.media;
  }

  /**
   * Promotes a bot to admin on a private storage channel using the user's client,
   * then resolves and returns the bot's own channel accessHash.
   */
  async promoteAndResolveBotChannel(
    userClient: TelegramClient,
    botClient: TelegramClient,
    channel: { telegramChannelId: bigint; accessHash: string },
    botUsername: string,
  ): Promise<string> {
    const userChannelPeer = buildInputPeerChannel(channel.telegramChannelId, channel.accessHash);
    const normalizedUsername = botUsername.replace(/^@/, '');

    await userClient.editAdminRights({
      chatId: userChannelPeer,
      userId: normalizedUsername,
      rights: {
        postMessages: true,
        editMessages: true,
        deleteMessages: true,
        changeInfo: false,
        inviteUsers: false,
        banUsers: false,
        pinMessages: true,
        addAdmins: false,
        anonymous: false,
        manageCall: false,
        other: true,
      },
      rank: 'TeleVault Worker',
    });

    const bareChannelId = Number(channel.telegramChannelId);

    // First attempt: channels.getChannels from bot client
    try {
      const chatsRes = await botClient.call({
        _: 'channels.getChannels',
        id: [{ _: 'inputChannel', channelId: bareChannelId, accessHash: Long.ZERO }],
      });
      for (const ch of chatsRes.chats) {
        if (ch._ === 'channel' && ch.id === bareChannelId && ch.accessHash) {
          return ch.accessHash.toString();
        }
      }
    } catch {
      // Fallback below via live channel message update capture
    }

    // Fallback: send a temporary handshake message from user so Telegram pushes the channel entity to bot
    let resolvedHash: string | null = null;
    let resolver: ((hash: string) => void) | null = null;

    const hashPromise = new Promise<string>((resolve) => {
      resolver = resolve;
    });

    const onMessage = (msg: { chat: { type: string; raw: { _: string; id: number; accessHash?: Long } } }) => {
      if (
        msg.chat.type === 'chat' &&
        msg.chat.raw._ === 'channel' &&
        msg.chat.raw.id === bareChannelId &&
        msg.chat.raw.accessHash
      ) {
        resolvedHash = msg.chat.raw.accessHash.toString();
        resolver?.(resolvedHash);
      }
    };

    botClient.onNewMessage.add(onMessage as never);
    let handshakeMsgId: number | null = null;

    try {
      const sent = await userClient.sendText(userChannelPeer, 'TeleVault bot worker handshake');
      handshakeMsgId = sent.id;

      const timeoutPromise = new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), 8000);
      });

      const captured = await Promise.race([hashPromise, timeoutPromise]);
      if (captured) {
        return captured;
      }
    } finally {
      botClient.onNewMessage.remove(onMessage as never);
      if (handshakeMsgId !== null) {
        await userClient
          .deleteMessagesById(userChannelPeer, [handshakeMsgId], { revoke: true })
          .catch(() => {});
      }
    }

    // One final try after message exchange
    const finalChats = await botClient.call({
      _: 'channels.getChannels',
      id: [{ _: 'inputChannel', channelId: bareChannelId, accessHash: Long.ZERO }],
    });
    for (const ch of finalChats.chats) {
      if (ch._ === 'channel' && ch.id === bareChannelId && ch.accessHash) {
        return ch.accessHash.toString();
      }
    }

    throw new Error(
      `Could not resolve bot access hash for channel ${bareChannelId}. Ensure the bot can be added as an administrator.`,
    );
  }

  async evictUser(userId: string): Promise<void> {
    const entry = this.userClients.get(userId);
    if (entry) {
      entry.destroyed = true;
      this.userClients.delete(userId);
      await entry.client.destroy().catch(() => {});
    }
  }

  async evictBot(botWorkerId: string): Promise<void> {
    const entry = this.botClients.get(botWorkerId);
    if (entry) {
      entry.destroyed = true;
      this.botClients.delete(botWorkerId);
      await entry.client.destroy().catch(() => {});
    }
  }

  async evictIdle(): Promise<void> {
    const cutoff = Date.now() - CLIENT_IDLE_TTL_MS;
    for (const [id, entry] of this.userClients.entries()) {
      if (entry.inFlight === 0 && entry.lastUsedAt < cutoff) {
        entry.destroyed = true;
        this.userClients.delete(id);
        await entry.client.destroy().catch(() => {});
      }
    }
    for (const [id, entry] of this.botClients.entries()) {
      if (entry.inFlight === 0 && entry.lastUsedAt < cutoff) {
        entry.destroyed = true;
        this.botClients.delete(id);
        await entry.client.destroy().catch(() => {});
      }
    }
  }

  async shutdown(): Promise<void> {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    for (const entry of this.userClients.values()) {
      entry.destroyed = true;
      await entry.client.destroy().catch(() => {});
    }
    for (const entry of this.botClients.values()) {
      entry.destroyed = true;
      await entry.client.destroy().catch(() => {});
    }
    this.userClients.clear();
    this.botClients.clear();
  }
}

export const telegramPool = new TelegramClientPool();
