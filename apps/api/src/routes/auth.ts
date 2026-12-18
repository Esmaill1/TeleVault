import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { TelegramClient, User as TgUser } from '@mtcute/node';
import { prisma } from '@televault/db';
import {
  PhoneSendCodeSchema,
  PhoneVerifySchema,
  TwoFactorVerifySchema,
} from '@televault/shared';
import { getCookieSameSite, getEnv, requireJwtSecret, requireMasterKey } from '../config/env.js';
import { extractAuthToken, requireAuth, SESSION_COOKIE_NAME } from '../middleware/auth.js';
import { encryptSecret, sha256String, signAuthJwt } from '../security/vault.js';
import { telegramPool } from '../telegram/client-pool.js';
import { formatTelegramError, isSessionPasswordNeeded } from '../telegram/peer-helpers.js';
import { serializeUser } from '../utils/serializers.js';

interface PendingLogin {
  id: string;
  mode: 'qr' | 'phone';
  client: TelegramClient;
  status: 'WAITING' | 'SCANNED' | 'PASSWORD_REQUIRED' | 'AUTHENTICATED' | 'EXPIRED' | 'ERROR';
  qrUrl?: string;
  qrExpiresAt?: string;
  phone?: string;
  phoneCodeHash?: string;
  error?: string;
  userDto?: ReturnType<typeof serializeUser>;
  authToken?: string;
  expiresAtMs: number;
  abortController: AbortController;
  // Synchronization for QR 2FA
  awaitingPasswordResolve?: (password: string) => void;
  passwordAttemptDone?: {
    resolve: (res: { ok: boolean; error?: string }) => void;
  };
}

const LOGIN_TTL_MS = 5 * 60 * 1000;
const pendingLogins = new Map<string, PendingLogin>();

const sweepTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, entry] of pendingLogins.entries()) {
    if (now > entry.expiresAtMs) {
      entry.status = 'EXPIRED';
      entry.abortController.abort();
      void entry.client.destroy().catch(() => {});
      pendingLogins.delete(id);
    }
  }
}, 30 * 1000);
sweepTimer.unref();

function setSessionCookie(reply: FastifyReply, jwt: string): void {
  const env = getEnv();
  reply.setCookie(SESSION_COOKIE_NAME, jwt, {
    httpOnly: true,
    sameSite: getCookieSameSite(env),
    secure: env.COOKIE_SECURE,
    path: '/',
    maxAge: 30 * 24 * 60 * 60,
  });
}

async function persistAuthorizedUser(
  client: TelegramClient,
  tgUser: TgUser,
  phoneRaw?: string,
) {
  const masterKey = requireMasterKey(getEnv());
  const jwtSecret = requireJwtSecret(getEnv());
  const sessionString = await client.exportSession();
  const encryptedSession = encryptSecret(sessionString, masterKey);
  const telegramUserId = BigInt(tgUser.id);
  const phoneHash = phoneRaw ? sha256String(phoneRaw) : undefined;

  const user = await prisma.user.upsert({
    where: { telegramUserId },
    create: {
      telegramUserId,
      username: tgUser.username ?? null,
      firstName: tgUser.firstName ?? null,
      lastName: tgUser.lastName ?? null,
      phoneHash: phoneHash ?? null,
      isPremium: tgUser.isPremium,
      encryptedSession,
    },
    update: {
      username: tgUser.username ?? null,
      firstName: tgUser.firstName ?? null,
      lastName: tgUser.lastName ?? null,
      ...(phoneHash ? { phoneHash } : {}),
      isPremium: tgUser.isPremium,
      encryptedSession,
    },
    include: { channels: true },
  });

  // Evict stale cached user client if re-authenticated
  await telegramPool.evictUser(user.id);
  const authToken = await signAuthJwt(user.id, jwtSecret);
  const userDto = serializeUser(user);

  return { userDto, authToken };
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/auth/qr/start', async (_req, reply) => {
    const loginId = crypto.randomUUID();
    const client = telegramPool.createEphemeralClient({ disableUpdates: false });
    const abortController = new AbortController();

    const pending: PendingLogin = {
      id: loginId,
      mode: 'qr',
      client,
      status: 'WAITING',
      expiresAtMs: Date.now() + LOGIN_TTL_MS,
      abortController,
    };
    pendingLogins.set(loginId, pending);

    let resolveFirstQr: (url: string) => void = () => {};
    let rejectFirstQr: (err: Error) => void = () => {};
    const firstQrPromise = new Promise<string>((resolve, reject) => {
      resolveFirstQr = resolve;
      rejectFirstQr = reject;
    });
    let firstQrSettled = false;

    // Run QR sign-in asynchronously
    void (async () => {
      try {
        await client.connect();
        const me = await client.signInQr({
          abortSignal: abortController.signal,
          onUrlUpdated: (url, expires) => {
            pending.qrUrl = url;
            pending.qrExpiresAt = expires.toISOString();
            if (pending.status === 'SCANNED') {
              pending.status = 'WAITING';
            }
            if (!firstQrSettled) {
              firstQrSettled = true;
              resolveFirstQr(url);
            }
          },
          onQrScanned: () => {
            pending.status = 'SCANNED';
          },
          password: () => {
            pending.status = 'PASSWORD_REQUIRED';
            if (pending.passwordAttemptDone) {
              pending.passwordAttemptDone.resolve({
                ok: false,
                error: 'Invalid two-step verification password',
              });
              pending.passwordAttemptDone = undefined;
            }
            return new Promise<string>((resolve) => {
              pending.awaitingPasswordResolve = resolve;
            });
          },
          invalidPasswordCallback: () => {
            pending.status = 'PASSWORD_REQUIRED';
            if (pending.passwordAttemptDone) {
              pending.passwordAttemptDone.resolve({
                ok: false,
                error: 'Invalid two-step verification password',
              });
              pending.passwordAttemptDone = undefined;
            }
          },
        });

        const { userDto, authToken } = await persistAuthorizedUser(client, me);
        pending.userDto = userDto;
        pending.authToken = authToken;
        pending.status = 'AUTHENTICATED';
        pending.passwordAttemptDone?.resolve({ ok: true });
        pending.passwordAttemptDone = undefined;
      } catch (err) {
        if (pending.status === 'EXPIRED' || abortController.signal.aborted) {
          return;
        }
        const message = formatTelegramError(err);
        pending.status = 'ERROR';
        pending.error = message;
        pending.passwordAttemptDone?.resolve({ ok: false, error: message });
        pending.passwordAttemptDone = undefined;
        if (!firstQrSettled) {
          firstQrSettled = true;
          rejectFirstQr(new Error(message));
        }
      } finally {
        await client.destroy().catch(() => {});
      }
    })();

    try {
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Timed out generating Telegram QR code')), 12000),
      );
      await Promise.race([firstQrPromise, timeout]);
      return reply.send({
        loginId,
        qrUrl: pending.qrUrl,
        expiresAt: pending.qrExpiresAt,
      });
    } catch (err) {
      pending.abortController.abort();
      pendingLogins.delete(loginId);
      return reply.code(502).send({
        error: err instanceof Error ? err.message : 'Failed to start QR login',
      });
    }
  });

  app.get<{ Params: { loginId: string } }>('/api/auth/qr/:loginId/status', async (req, reply) => {
    const pending = pendingLogins.get(req.params.loginId);
    if (!pending) {
      return reply.code(404).send({ status: 'EXPIRED', error: 'Login session expired' });
    }

    if (pending.status === 'AUTHENTICATED' && pending.authToken && pending.userDto) {
      setSessionCookie(reply, pending.authToken);
      const user = pending.userDto;
      const token = pending.authToken;
      pendingLogins.delete(pending.id);
      return reply.send({ status: 'AUTHENTICATED', user, token });
    }

    if (pending.status === 'ERROR') {
      const errMsg = pending.error ?? 'QR login failed';
      pendingLogins.delete(pending.id);
      return reply.send({ status: 'ERROR', error: errMsg });
    }

    return reply.send({
      status: pending.status,
      qrUrl: pending.qrUrl,
      expiresAt: pending.qrExpiresAt,
    });
  });

  app.post('/api/auth/phone/send-code', async (req, reply) => {
    const parsed = PhoneSendCodeSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid phone number' });
    }

    const client = telegramPool.createEphemeralClient({ disableUpdates: true });
    try {
      await client.connect();
      const result = await client.sendCode({ phone: parsed.data.phone });

      if ('id' in result) {
        const { userDto, authToken } = await persistAuthorizedUser(client, result, parsed.data.phone);
        await client.destroy().catch(() => {});
        setSessionCookie(reply, authToken);
        return reply.send({ status: 'AUTHENTICATED', user: userDto, token: authToken });
      }

      const loginId = crypto.randomUUID();
      pendingLogins.set(loginId, {
        id: loginId,
        mode: 'phone',
        client,
        status: 'WAITING',
        phone: parsed.data.phone,
        phoneCodeHash: result.phoneCodeHash,
        expiresAtMs: Date.now() + LOGIN_TTL_MS,
        abortController: new AbortController(),
      });

      return reply.send({
        status: 'CODE_SENT',
        loginId,
        deliveryType: result.type,
      });
    } catch (err) {
      await client.destroy().catch(() => {});
      return reply.code(400).send({ error: formatTelegramError(err) });
    }
  });

  app.post('/api/auth/phone/verify', async (req, reply) => {
    const parsed = PhoneVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid verification payload' });
    }

    const pending = pendingLogins.get(parsed.data.loginId);
    if (!pending || pending.mode !== 'phone' || !pending.phone || !pending.phoneCodeHash) {
      return reply.code(404).send({ error: 'Login session expired. Please request a new code.' });
    }

    try {
      const me = await pending.client.signIn({
        phone: pending.phone,
        phoneCodeHash: pending.phoneCodeHash,
        phoneCode: parsed.data.code,
      });

      const { userDto, authToken } = await persistAuthorizedUser(pending.client, me, pending.phone);
      await pending.client.destroy().catch(() => {});
      pendingLogins.delete(pending.id);
      setSessionCookie(reply, authToken);

      return reply.send({ status: 'AUTHENTICATED', user: userDto, token: authToken });
    } catch (err) {
      if (isSessionPasswordNeeded(err)) {
        pending.status = 'PASSWORD_REQUIRED';
        return reply.send({ status: 'PASSWORD_REQUIRED', loginId: pending.id });
      }
      return reply.code(400).send({ error: formatTelegramError(err) });
    }
  });

  app.post('/api/auth/2fa/verify', async (req, reply) => {
    const parsed = TwoFactorVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Password is required' });
    }

    const pending = pendingLogins.get(parsed.data.loginId);
    if (!pending) {
      return reply.code(404).send({ error: 'Login session expired. Please restart login.' });
    }

    if (pending.mode === 'phone') {
      try {
        const me = await pending.client.checkPassword(parsed.data.password);
        const { userDto, authToken } = await persistAuthorizedUser(pending.client, me, pending.phone);
        await pending.client.destroy().catch(() => {});
        pendingLogins.delete(pending.id);
        setSessionCookie(reply, authToken);
        return reply.send({ status: 'AUTHENTICATED', user: userDto, token: authToken });
      } catch (err) {
        return reply.code(400).send({ error: formatTelegramError(err) });
      }
    }

    // QR mode 2FA: hand password to signInQr callback and wait for completion/rejection
    if (!pending.awaitingPasswordResolve) {
      return reply.code(400).send({ error: 'QR login is not awaiting a 2FA password' });
    }

    const attemptPromise = new Promise<{ ok: boolean; error?: string }>((resolve) => {
      pending.passwordAttemptDone = { resolve };
    });

    const resolver = pending.awaitingPasswordResolve;
    pending.awaitingPasswordResolve = undefined;
    resolver(parsed.data.password);

    const outcome = await Promise.race([
      attemptPromise,
      new Promise<{ ok: boolean; error?: string }>((resolve) =>
        setTimeout(() => resolve({ ok: false, error: '2FA verification timed out' }), 15000),
      ),
    ]);

    if (!outcome.ok) {
      return reply.code(400).send({ error: outcome.error ?? 'Invalid 2FA password' });
    }

    if (pending.authToken && pending.userDto) {
      setSessionCookie(reply, pending.authToken);
      const user = pending.userDto;
      const token = pending.authToken;
      pendingLogins.delete(pending.id);
      return reply.send({ status: 'AUTHENTICATED', user, token });
    }

    return reply.code(500).send({ error: 'Login completed without session payload' });
  });

  app.get('/api/auth/me', { preHandler: [requireAuth] }, async (req, reply) => {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      include: { channels: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] } },
    });

    if (!user) {
      reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
      return reply.code(401).send({ error: 'User not found' });
    }

    return reply.send({ user: serializeUser(user) });
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = extractAuthToken(req);
    if (token) {
      // Best effort pool cleanup if valid JWT
      await requireAuth(req, reply).catch(() => {});
      if (req.userId) {
        await telegramPool.evictUser(req.userId);
      }
    }
    const env = getEnv();
    reply.clearCookie(SESSION_COOKIE_NAME, {
      path: '/',
      sameSite: getCookieSameSite(env),
      secure: env.COOKIE_SECURE,
    });
    return reply.send({ ok: true });
  });
}
