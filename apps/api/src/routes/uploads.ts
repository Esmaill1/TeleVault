import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { InputMedia } from '@mtcute/node';
import sharp from 'sharp';
import { prisma } from '@televault/db';
import {
  classifyFile,
  InitUploadSchema,
  type UploadStatusDto,
} from '@televault/shared';
import { getEnv } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { telegramPool } from '../telegram/client-pool.js';
import { formatTelegramError, getFloodWaitSeconds } from '../telegram/peer-helpers.js';
import { serializeFile } from '../utils/serializers.js';

function parseReceivedChunks(raw: string): number[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((n): n is number => typeof n === 'number' && Number.isInteger(n))
      : [];
  } catch {
    return [];
  }
}

export const BROWSER_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MiB

const uploadStates = new Map<string, UploadStatusDto>();
const chunkMutexes = new Map<string, Promise<void>>();

function withUploadLock<T>(uploadId: string, task: () => Promise<T>): Promise<T> {
  const previous = chunkMutexes.get(uploadId) ?? Promise.resolve();
  const next = previous.then(task, task);
  const tail = next.then(
    () => undefined,
    () => undefined,
  );
  chunkMutexes.set(uploadId, tail);
  void tail.finally(() => {
    if (chunkMutexes.get(uploadId) === tail) {
      chunkMutexes.delete(uploadId);
    }
  });
  return next;
}

async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function generateImageThumbnail(filePath: string): Promise<string | null> {
  try {
    const buf = await sharp(filePath)
      .rotate()
      .resize(320, 320, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 75 })
      .toBuffer();
    return `data:image/webp;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

async function finalizeUploadToTelegram(uploadId: string): Promise<void> {
  const env = getEnv();
  const session = await prisma.uploadSession.findUnique({ where: { id: uploadId } });
  if (!session) return;

  const payloadPath = path.join(session.tempDir, 'payload.bin');
  const classified = classifyFile(session.fileName, session.mimeType);
  const maxPartBytes = BigInt(env.MAX_TELEGRAM_PART_BYTES);
  const totalSize = session.totalSize;

  const totalParts =
    totalSize === 0n
      ? 0
      : Number((totalSize + maxPartBytes - 1n) / maxPartBytes);

  uploadStates.set(uploadId, {
    uploadId,
    status: 'FINALIZING',
    phase: 'SYNCING_TELEGRAM',
    telegramPercent: totalParts === 0 ? 100 : 0,
    currentPart: totalParts === 0 ? 0 : 1,
    totalParts,
  });

  try {
    const sha256 = totalSize > 0n ? await computeFileSha256(payloadPath) : sha256Empty();
    const thumbnailDataUrl =
      totalSize > 0n && classified.category === 'IMAGE'
        ? await generateImageThumbnail(payloadPath)
        : null;

    const uploadedParts: Array<{
      partIndex: number;
      telegramMessageId: number;
      sizeBytes: bigint;
      offsetStart: bigint;
      offsetEnd: bigint;
    }> = [];

    if (totalSize > 0n) {
      for (let partIndex = 0; partIndex < totalParts; partIndex += 1) {
        const offsetStart = BigInt(partIndex) * maxPartBytes;
        const remaining = totalSize - offsetStart;
        const partSize = remaining > maxPartBytes ? maxPartBytes : remaining;
        const offsetEnd = offsetStart + partSize - 1n;

        const partFileName =
          totalParts === 1
            ? session.fileName
            : `${session.fileName}.part${String(partIndex + 1).padStart(3, '0')}`;

        let sentMessageId: number | null = null;
        let preferUser = false;
        let attempts = 0;

        while (attempts < 3) {
          attempts += 1;
          const handle = await telegramPool.acquireTransferWorker(
            session.userId,
            session.storageChannelId,
            { preferUser },
          );

          try {
            const readStream = fs.createReadStream(payloadPath, {
              start: Number(offsetStart),
              end: Number(offsetEnd),
            });

            const uploadedFile = await handle.client.uploadFile({
              file: readStream,
              fileName: partFileName,
              fileSize: Number(partSize),
              fileMime: classified.normalizedMime,
              progressCallback: (uploaded, total) => {
                const partRatio = total > 0 ? uploaded / total : 1;
                const overallPercent = Math.min(
                  99,
                  Math.round(((partIndex + partRatio) / totalParts) * 100),
                );
                uploadStates.set(uploadId, {
                  uploadId,
                  status: 'FINALIZING',
                  phase: 'SYNCING_TELEGRAM',
                  telegramPercent: overallPercent,
                  currentPart: partIndex + 1,
                  totalParts,
                });
              },
            });

            const caption = `#televault file:${session.id} part:${partIndex + 1}/${totalParts} name:${session.fileName}`;
            const sentMsg = await handle.client.sendMedia(
              handle.peer,
              InputMedia.document(uploadedFile, {
                fileName: partFileName,
                fileMime: classified.normalizedMime,
              }),
              {
                caption,
                silent: true,
              },
            );

            sentMessageId = sentMsg.id;
            break;
          } catch (err) {
            const floodWait = getFloodWaitSeconds(err);
            if (floodWait !== null && handle.kind === 'bot' && handle.botWorkerId) {
              await telegramPool.reportFloodWait(handle.botWorkerId, floodWait);
              preferUser = true;
              continue;
            }
            if (attempts >= 3) {
              throw err;
            }
          } finally {
            handle.release();
          }
        }

        if (sentMessageId === null) {
          throw new Error(`Failed to send part ${partIndex + 1} to Telegram`);
        }

        uploadedParts.push({
          partIndex,
          telegramMessageId: sentMessageId,
          sizeBytes: partSize,
          offsetStart,
          offsetEnd,
        });
      }
    }

    const createdFile = await prisma.$transaction(async (tx) => {
      const file = await tx.file.create({
        data: {
          userId: session.userId,
          storageChannelId: session.storageChannelId,
          folderId: session.folderId,
          name: session.fileName,
          extension: classified.extension,
          mimeType: classified.normalizedMime,
          category: classified.category,
          sizeBytes: session.totalSize,
          sha256,
          thumbnailDataUrl,
          parts: {
            create: uploadedParts.map((p) => ({
              partIndex: p.partIndex,
              telegramMessageId: p.telegramMessageId,
              sizeBytes: p.sizeBytes,
              offsetStart: p.offsetStart,
              offsetEnd: p.offsetEnd,
            })),
          },
        },
        include: {
          parts: { select: { id: true } },
          tags: { include: { tag: true } },
          storageChannel: { select: { title: true } },
        },
      });

      await tx.uploadSession.update({
        where: { id: session.id },
        data: { status: 'COMPLETED' },
      });

      return file;
    });

    uploadStates.set(uploadId, {
      uploadId,
      status: 'COMPLETED',
      phase: 'COMPLETED',
      telegramPercent: 100,
      currentPart: totalParts,
      totalParts,
      file: serializeFile(createdFile),
    });
  } catch (err) {
    await prisma.uploadSession
      .update({
        where: { id: uploadId },
        data: { status: 'FAILED' },
      })
      .catch(() => {});

    uploadStates.set(uploadId, {
      uploadId,
      status: 'FAILED',
      phase: 'FAILED',
      telegramPercent: 0,
      currentPart: 0,
      totalParts,
      error: formatTelegramError(err),
    });
  } finally {
    await fsp.rm(session.tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

function sha256Empty(): string {
  return crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex');
}

export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/uploads/init', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = InitUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid upload init payload' });
    }

    const channel = parsed.data.storageChannelId
      ? await prisma.storageChannel.findFirst({
          where: { id: parsed.data.storageChannelId, userId: req.userId },
        })
      : await prisma.storageChannel.findFirst({
          where: { userId: req.userId },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        });

    if (!channel) {
      return reply.code(400).send({
        error: 'No storage channel configured. Complete channel setup first.',
      });
    }

    if (parsed.data.folderId) {
      const folder = await prisma.folder.findFirst({
        where: { id: parsed.data.folderId, userId: req.userId, trashedAt: null },
      });
      if (!folder) {
        return reply.code(404).send({ error: 'Target folder not found' });
      }
    }

    const env = getEnv();
    const uploadId = crypto.randomUUID();
    const tempDir = path.resolve(env.UPLOAD_TEMP_DIR, uploadId);
    await fsp.mkdir(tempDir, { recursive: true });
    await fsp.writeFile(path.join(tempDir, 'payload.bin'), Buffer.alloc(0));

    const totalSize = parsed.data.totalSize;
    const totalChunks =
      totalSize === 0n
        ? 0
        : Number((totalSize + BigInt(BROWSER_CHUNK_SIZE) - 1n) / BigInt(BROWSER_CHUNK_SIZE));

    const session = await prisma.uploadSession.create({
      data: {
        id: uploadId,
        userId: req.userId,
        storageChannelId: channel.id,
        folderId: parsed.data.folderId,
        fileName: parsed.data.fileName,
        mimeType: parsed.data.mimeType,
        totalSize,
        chunkSize: BROWSER_CHUNK_SIZE,
        totalChunks,
        receivedChunks: '[]',
        status: 'ACTIVE',
        tempDir,
      },
    });

    uploadStates.set(uploadId, {
      uploadId,
      status: 'ACTIVE',
      phase: 'UPLOADING_CHUNKS',
      telegramPercent: 0,
      currentPart: 0,
      totalParts: 0,
    });

    return reply.code(201).send({
      uploadId: session.id,
      chunkSize: session.chunkSize,
      totalChunks: session.totalChunks,
      receivedChunks: parseReceivedChunks(session.receivedChunks),
    });
  });

  app.put<{ Params: { id: string; index: string } }>(
    '/api/uploads/:id/chunk/:index',
    {
      preHandler: [requireAuth],
      bodyLimit: 16 * 1024 * 1024,
    },
    async (req, reply) => {
      const chunkIndex = Number(req.params.index);
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
        return reply.code(400).send({ error: 'Invalid chunk index' });
      }

      const bodyBuffer = Buffer.isBuffer(req.body)
        ? req.body
        : req.body instanceof Uint8Array
          ? Buffer.from(req.body)
          : null;

      if (!bodyBuffer) {
        return reply.code(400).send({ error: 'Expected binary application/octet-stream chunk' });
      }

      return withUploadLock(req.params.id, async () => {
        const session = await prisma.uploadSession.findFirst({
          where: { id: req.params.id, userId: req.userId },
        });
        if (!session) {
          return reply.code(404).send({ error: 'Upload session not found' });
        }
        if (session.status !== 'ACTIVE') {
          return reply.code(409).send({ error: `Upload session is ${session.status}` });
        }
        if (chunkIndex >= session.totalChunks) {
          return reply.code(400).send({ error: 'Chunk index out of bounds' });
        }

        const chunkOffset = BigInt(chunkIndex) * BigInt(session.chunkSize);
        const expectedRemaining = session.totalSize - chunkOffset;
        const expectedLength =
          expectedRemaining > BigInt(session.chunkSize)
            ? session.chunkSize
            : Number(expectedRemaining);

        if (bodyBuffer.length !== expectedLength) {
          return reply.code(400).send({
            error: `Invalid chunk size: expected ${expectedLength} bytes, got ${bodyBuffer.length}`,
          });
        }

        const payloadPath = path.join(session.tempDir, 'payload.bin');
        const fh = await fsp.open(payloadPath, 'r+');
        try {
          await fh.write(bodyBuffer, 0, bodyBuffer.length, Number(chunkOffset));
        } finally {
          await fh.close();
        }

        const received = parseReceivedChunks(session.receivedChunks);
        if (!received.includes(chunkIndex)) {
          const updated = [...received, chunkIndex].sort((a, b) => a - b);
          await prisma.uploadSession.update({
            where: { id: session.id },
            data: { receivedChunks: JSON.stringify(updated) },
          });
        }

        return reply.send({ ok: true, chunkIndex });
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/uploads/:id/complete',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const session = await prisma.uploadSession.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!session) {
        return reply.code(404).send({ error: 'Upload session not found' });
      }
      if (session.status === 'COMPLETED') {
        const cached = uploadStates.get(session.id);
        return reply.send(cached ?? { uploadId: session.id, status: 'COMPLETED', phase: 'COMPLETED', telegramPercent: 100, currentPart: 0, totalParts: 0 });
      }
      if (session.status === 'FINALIZING') {
        return reply.code(202).send(
          uploadStates.get(session.id) ?? {
            uploadId: session.id,
            status: 'FINALIZING',
            phase: 'SYNCING_TELEGRAM',
            telegramPercent: 0,
            currentPart: 1,
            totalParts: 1,
          },
        );
      }
      if (session.status !== 'ACTIVE') {
        return reply.code(409).send({ error: `Upload session is ${session.status}` });
      }

      const received = parseReceivedChunks(session.receivedChunks);
      if (received.length !== session.totalChunks) {
        return reply.code(400).send({
          error: `Missing chunks: received ${received.length} of ${session.totalChunks}`,
        });
      }

      await prisma.uploadSession.update({
        where: { id: session.id },
        data: { status: 'FINALIZING' },
      });

      void finalizeUploadToTelegram(session.id);

      return reply.code(202).send(
        uploadStates.get(session.id) ?? {
          uploadId: session.id,
          status: 'FINALIZING',
          phase: 'SYNCING_TELEGRAM',
          telegramPercent: 0,
          currentPart: 1,
          totalParts: 1,
        },
      );
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/uploads/:id/status',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const memState = uploadStates.get(req.params.id);
      if (memState) {
        return reply.send(memState);
      }

      const session = await prisma.uploadSession.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!session) {
        return reply.code(404).send({ error: 'Upload session not found' });
      }

      return reply.send({
        uploadId: session.id,
        status: session.status,
        phase:
          session.status === 'COMPLETED'
            ? 'COMPLETED'
            : session.status === 'ABORTED'
              ? 'ABORTED'
              : session.status === 'FAILED'
                ? 'FAILED'
                : session.status === 'FINALIZING'
                  ? 'SYNCING_TELEGRAM'
                  : 'UPLOADING_CHUNKS',
        telegramPercent: session.status === 'COMPLETED' ? 100 : 0,
        currentPart: 0,
        totalParts: 0,
      } satisfies UploadStatusDto);
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/uploads/:id',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const session = await prisma.uploadSession.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!session) {
        return reply.code(404).send({ error: 'Upload session not found' });
      }

      await prisma.uploadSession.update({
        where: { id: session.id },
        data: { status: 'ABORTED' },
      });
      uploadStates.set(session.id, {
        uploadId: session.id,
        status: 'ABORTED',
        phase: 'ABORTED',
        telegramPercent: 0,
        currentPart: 0,
        totalParts: 0,
      });
      await fsp.rm(session.tempDir, { recursive: true, force: true }).catch(() => {});

      return reply.send({ ok: true });
    },
  );
}
