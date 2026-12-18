import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { InputMedia } from '@mtcute/node';
import sharp from 'sharp';
import { prisma } from '@televault/db';
import {
  classifyFile,
  type TransferJobDto,
} from '@televault/shared';
import { getEnv, requireJwtSecret, requireMasterKey, requireTelegramCreds } from '../config/env.js';
import { decryptSecret, signWorkerCallbackJwt } from '../security/vault.js';
import { telegramPool } from '../telegram/client-pool.js';
import { formatTelegramError, getFloodWaitSeconds } from '../telegram/peer-helpers.js';
import {
  getGoogleFileMetadata,
  getValidGoogleAccessToken,
  listGoogleDriveFiles,
} from './google-drive.js';
import {
  getGoogleWorkspaceExport,
  GOOGLE_FOLDER_MIME,
  GOOGLE_SHORTCUT_MIME,
  isGoogleWorkspaceFile,
  normalizeExportFileName,
} from './google-drive-utils.js';

const MAX_EXPANSION_ITEMS = 500;
const MAX_EXPANSION_DEPTH = 10;
const MAX_IMAGE_THUMB_BYTES = 15 * 1024 * 1024;

const activeJobAborters = new Map<string, AbortController>();

interface ExpandedTransferFile {
  googleFileId: string;
  name: string;
  mimeType: string;
  sizeBytes: bigint;
  targetFolderId: string | null;
}

export function serializeTransferJob(
  job: {
    id: string;
    status: string;
    workerMode: string;
    targetFolderId: string | null;
    totalFiles: number;
    completedFiles: number;
    failedFiles: number;
    totalBytes: bigint;
    transferredBytes: bigint;
    currentFileName: string | null;
    error: string | null;
    createdAt: Date;
    updatedAt: Date;
    items: Array<{
      id: string;
      googleFileId: string;
      name: string;
      mimeType: string;
      sizeBytes: bigint;
      targetFolderId: string | null;
      status: string;
      progressPercent: number;
      televaultFileId: string | null;
      error: string | null;
    }>;
  },
): TransferJobDto {
  return {
    id: job.id,
    status: job.status,
    workerMode: job.workerMode === 'COLAB' ? 'COLAB' : 'SERVER',
    targetFolderId: job.targetFolderId,
    totalFiles: job.totalFiles,
    completedFiles: job.completedFiles,
    failedFiles: job.failedFiles,
    totalBytes: job.totalBytes.toString(),
    transferredBytes: job.transferredBytes.toString(),
    currentFileName: job.currentFileName,
    error: job.error,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
    items: job.items.map((item) => ({
      id: item.id,
      googleFileId: item.googleFileId,
      name: item.name,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes.toString(),
      targetFolderId: item.targetFolderId,
      status: item.status,
      progressPercent: item.progressPercent,
      televaultFileId: item.televaultFileId,
      error: item.error,
    })),
  };
}

async function ensureTeleVaultFolder(
  userId: string,
  parentId: string | null,
  name: string,
): Promise<string> {
  const existing = await prisma.folder.findFirst({
    where: {
      userId,
      parentId,
      name,
      trashedAt: null,
    },
    select: { id: true },
  });
  if (existing) return existing.id;

  const created = await prisma.folder.create({
    data: { userId, parentId, name },
    select: { id: true },
  });
  return created.id;
}

async function expandGoogleSelection(
  userId: string,
  accessToken: string,
  selected: Array<{ id: string; name: string; mimeType: string; sizeBytes?: string }>,
  rootTargetFolderId: string | null,
): Promise<ExpandedTransferFile[]> {
  const results: ExpandedTransferFile[] = [];
  const visitedFolders = new Set<string>();

  async function walkFolder(
    googleFolderId: string,
    televaultParentId: string | null,
    depth: number,
  ): Promise<void> {
    if (depth > MAX_EXPANSION_DEPTH || results.length >= MAX_EXPANSION_ITEMS) return;
    if (visitedFolders.has(googleFolderId)) return;
    visitedFolders.add(googleFolderId);

    let pageToken: string | undefined;
    do {
      const page = await listGoogleDriveFiles(accessToken, {
        folderId: googleFolderId,
        pageToken,
        pageSize: 100,
      });

      for (const child of page.items) {
        if (results.length >= MAX_EXPANSION_ITEMS) break;

        if (child.isFolder) {
          const childTvFolderId = await ensureTeleVaultFolder(
            userId,
            televaultParentId,
            child.name,
          );
          await walkFolder(child.id, childTvFolderId, depth + 1);
        } else if (child.mimeType === GOOGLE_SHORTCUT_MIME) {
          const meta = await getGoogleFileMetadata(accessToken, child.id).catch(() => null);
          const targetId = meta?.shortcutDetails?.targetId;
          const targetMime = meta?.shortcutDetails?.targetMimeType;
          if (!targetId || !targetMime) continue;
          if (targetMime === GOOGLE_FOLDER_MIME) {
            const childTvFolderId = await ensureTeleVaultFolder(
              userId,
              televaultParentId,
              child.name,
            );
            await walkFolder(targetId, childTvFolderId, depth + 1);
          } else {
            const targetMeta = await getGoogleFileMetadata(accessToken, targetId).catch(() => null);
            if (!targetMeta) continue;
            results.push({
              googleFileId: targetMeta.id,
              name: child.name,
              mimeType: targetMeta.mimeType,
              sizeBytes: targetMeta.size ? BigInt(targetMeta.size) : 0n,
              targetFolderId: televaultParentId,
            });
          }
        } else {
          results.push({
            googleFileId: child.id,
            name: child.name,
            mimeType: child.mimeType,
            sizeBytes: child.sizeBytes ? BigInt(child.sizeBytes) : 0n,
            targetFolderId: televaultParentId,
          });
        }
      }

      pageToken = page.nextPageToken ?? undefined;
    } while (pageToken && results.length < MAX_EXPANSION_ITEMS);
  }

  for (const item of selected) {
    if (results.length >= MAX_EXPANSION_ITEMS) break;

    if (item.mimeType === GOOGLE_FOLDER_MIME) {
      const folderId = await ensureTeleVaultFolder(userId, rootTargetFolderId, item.name);
      await walkFolder(item.id, folderId, 1);
    } else if (item.mimeType === GOOGLE_SHORTCUT_MIME) {
      const meta = await getGoogleFileMetadata(accessToken, item.id).catch(() => null);
      const targetId = meta?.shortcutDetails?.targetId;
      const targetMime = meta?.shortcutDetails?.targetMimeType;
      if (!targetId || !targetMime) continue;
      if (targetMime === GOOGLE_FOLDER_MIME) {
        const folderId = await ensureTeleVaultFolder(userId, rootTargetFolderId, item.name);
        await walkFolder(targetId, folderId, 1);
      } else {
        const targetMeta = await getGoogleFileMetadata(accessToken, targetId).catch(() => null);
        if (!targetMeta) continue;
        results.push({
          googleFileId: targetMeta.id,
          name: item.name,
          mimeType: targetMeta.mimeType,
          sizeBytes: targetMeta.size ? BigInt(targetMeta.size) : 0n,
          targetFolderId: rootTargetFolderId,
        });
      }
    } else {
      let size = item.sizeBytes ? BigInt(item.sizeBytes) : 0n;
      let mime = item.mimeType;
      if (size === 0n && !isGoogleWorkspaceFile(mime)) {
        const meta = await getGoogleFileMetadata(accessToken, item.id).catch(() => null);
        if (meta?.size) size = BigInt(meta.size);
        if (meta?.mimeType) mime = meta.mimeType;
      }
      results.push({
        googleFileId: item.id,
        name: item.name,
        mimeType: mime,
        sizeBytes: size,
        targetFolderId: rootTargetFolderId,
      });
    }
  }

  return results;
}

async function generateThumbnailFromBuffer(buf: Buffer): Promise<string | null> {
  try {
    const out = await sharp(buf)
      .rotate()
      .resize(320, 320, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 75 })
      .toBuffer();
    return `data:image/webp;base64,${out.toString('base64')}`;
  } catch {
    return null;
  }
}

async function transferBinaryFileFromGoogle(params: {
  userId: string;
  storageChannelId: string;
  item: {
    id: string;
    googleFileId: string;
    name: string;
    mimeType: string;
    sizeBytes: bigint;
    targetFolderId: string | null;
  };
  jobId: string;
  completedBytesBefore: bigint;
  signal: AbortSignal;
}): Promise<{ fileId: string; sizeBytes: bigint }> {
  const { userId, storageChannelId, item, jobId, completedBytesBefore, signal } = params;
  const env = getEnv();
  const maxPartBytes = BigInt(env.MAX_TELEGRAM_PART_BYTES);

  // Refresh size from Google metadata in case item was 0n when queued
  let accessToken = await getValidGoogleAccessToken(userId);
  const meta = await getGoogleFileMetadata(accessToken, item.googleFileId);
  const totalSize = meta.size ? BigInt(meta.size) : item.sizeBytes;
  const classified = classifyFile(item.name, meta.mimeType || item.mimeType);

  const totalParts =
    totalSize === 0n ? 0 : Number((totalSize + maxPartBytes - 1n) / maxPartBytes);

  const overallHash = crypto.createHash('sha256');
  const shouldCaptureThumb =
    classified.category === 'IMAGE' &&
    totalSize > 0n &&
    totalSize <= BigInt(MAX_IMAGE_THUMB_BYTES);
  const thumbChunks: Buffer[] = [];

  const uploadedParts: Array<{
    partIndex: number;
    telegramMessageId: number;
    sizeBytes: bigint;
    offsetStart: bigint;
    offsetEnd: bigint;
  }> = [];

  for (let partIndex = 0; partIndex < totalParts; partIndex += 1) {
    if (signal.aborted) throw new Error('Transfer cancelled');

    const offsetStart = BigInt(partIndex) * maxPartBytes;
    const remaining = totalSize - offsetStart;
    const partSize = remaining > maxPartBytes ? maxPartBytes : remaining;
    const offsetEnd = offsetStart + partSize - 1n;

    const partFileName =
      totalParts === 1
        ? item.name
        : `${item.name}.part${String(partIndex + 1).padStart(3, '0')}`;

    let sentMsgId: number | null = null;
    let preferUser = false;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (signal.aborted) throw new Error('Transfer cancelled');

      accessToken = await getValidGoogleAccessToken(userId);
      const downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.googleFileId)}?alt=media&acknowledgeAbuse=true&supportsAllDrives=true`;
      const gRes = await fetch(downloadUrl, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Range: `bytes=${offsetStart.toString()}-${offsetEnd.toString()}`,
        },
        signal,
      });

      if (!gRes.ok || !gRes.body) {
        const text = await gRes.text().catch(() => '');
        throw new Error(`Google Drive download failed (${gRes.status}): ${text.slice(0, 180)}`);
      }

      const partHash = crypto.createHash('sha256');
      const webReadable = gRes.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>;
      const nodeSource = Readable.fromWeb(webReadable);

      const tapTransform = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          partHash.update(chunk);
          if (shouldCaptureThumb && attempt === 0 && partIndex === 0) {
            thumbChunks.push(Buffer.from(chunk));
          }
          cb(null, chunk);
        },
      });

      nodeSource.on('error', (err) => tapTransform.destroy(err));
      const pipedStream = nodeSource.pipe(tapTransform);

      const handle = await telegramPool.acquireTransferWorker(userId, storageChannelId, {
        preferUser,
      });

      try {
        const uploadedFile = await handle.client.uploadFile({
          file: pipedStream,
          fileName: partFileName,
          fileSize: Number(partSize),
          fileMime: classified.normalizedMime,
          abortSignal: signal,
          progressCallback: (uploaded) => {
            const globalDone = offsetStart + BigInt(uploaded);
            const pct =
              totalSize > 0n
                ? Math.min(99, Number((globalDone * 100n) / totalSize))
                : 100;
            void prisma.transferJobItem
              .update({
                where: { id: item.id },
                data: { progressPercent: pct },
              })
              .catch(() => {});
            void prisma.transferJob
              .update({
                where: { id: jobId },
                data: { transferredBytes: completedBytesBefore + globalDone },
              })
              .catch(() => {});
          },
        });

        const sentMsg = await handle.client.sendMedia(
          handle.peer,
          InputMedia.document(uploadedFile, {
            fileName: partFileName,
            fileMime: classified.normalizedMime,
          }),
          {
            caption: `#televault import:gdrive part:${partIndex + 1}/${totalParts} name:${item.name}`,
            silent: true,
          },
        );

        sentMsgId = sentMsg.id;
        // For single-part files, partHash equals full-file sha256; for multi-part, store null or digest of last? Only set exact sha256 when 1 part
        if (totalParts === 1) {
          overallHash.update(partHash.digest());
        }
        break;
      } catch (err) {
        if (signal.aborted) throw err;
        const floodWait = getFloodWaitSeconds(err);
        if (floodWait !== null && handle.kind === 'bot' && handle.botWorkerId) {
          await telegramPool.reportFloodWait(handle.botWorkerId, floodWait);
          preferUser = true;
          continue;
        }
        if (attempt >= 2) throw err;
      } finally {
        handle.release();
      }
    }

    if (sentMsgId === null) {
      throw new Error(`Failed uploading part ${partIndex + 1} of ${item.name} to Telegram`);
    }

    uploadedParts.push({
      partIndex,
      telegramMessageId: sentMsgId,
      sizeBytes: partSize,
      offsetStart,
      offsetEnd,
    });
  }

  let sha256: string | null = null;
  if (totalSize === 0n) {
    sha256 = crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex');
  } else if (totalParts === 1) {
    // Re-use exact SHA-256 captured if 1 part; note overallHash hashed the digest above, so instead compute via thumbChunks or skip if >1 part.
    // Let's keep sha256 exact: if thumbChunks captured full buffer, compute directly; otherwise compute null for streamed multi-GB unless hashed in one pass.
    if (shouldCaptureThumb && thumbChunks.length > 0) {
      sha256 = crypto.createHash('sha256').update(Buffer.concat(thumbChunks)).digest('hex');
    }
  }

  const thumbnailDataUrl =
    shouldCaptureThumb && thumbChunks.length > 0
      ? await generateThumbnailFromBuffer(Buffer.concat(thumbChunks))
      : null;

  const file = await prisma.file.create({
    data: {
      userId,
      storageChannelId,
      folderId: item.targetFolderId,
      name: item.name,
      extension: classified.extension,
      mimeType: classified.normalizedMime,
      category: classified.category,
      sizeBytes: totalSize,
      sha256,
      thumbnailDataUrl,
      parts: {
        create: uploadedParts,
      },
    },
    select: { id: true, sizeBytes: true },
  });

  return { fileId: file.id, sizeBytes: file.sizeBytes };
}

async function transferWorkspaceExportFromGoogle(params: {
  userId: string;
  storageChannelId: string;
  item: {
    id: string;
    googleFileId: string;
    name: string;
    mimeType: string;
    targetFolderId: string | null;
  };
  signal: AbortSignal;
}): Promise<{ fileId: string; sizeBytes: bigint }> {
  const { userId, storageChannelId, item, signal } = params;
  const spec = getGoogleWorkspaceExport(item.mimeType);
  if (!spec) {
    throw new Error(`Unsupported Google Workspace file type: ${item.mimeType}`);
  }

  const env = getEnv();
  const exportName = normalizeExportFileName(item.name, spec.extension);
  const tempDir = path.resolve(env.UPLOAD_TEMP_DIR, `gdrive-${item.id}`);
  const tempFile = path.join(tempDir, 'export.bin');
  await fsp.mkdir(tempDir, { recursive: true });

  try {
    const accessToken = await getValidGoogleAccessToken(userId);
    const exportUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.googleFileId)}/export?mimeType=${encodeURIComponent(spec.exportMime)}&supportsAllDrives=true`;
    const gRes = await fetch(exportUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });

    if (!gRes.ok || !gRes.body) {
      const msg = await gRes.text().catch(() => '');
      throw new Error(`Google export failed (${gRes.status}): ${msg.slice(0, 180)}`);
    }

    const hash = crypto.createHash('sha256');
    const outStream = fs.createWriteStream(tempFile);
    const webReadable = gRes.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>;
    const reader = Readable.fromWeb(webReadable);

    let totalBytes = 0;
    await new Promise<void>((resolve, reject) => {
      reader.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        hash.update(chunk);
      });
      reader.on('error', reject);
      outStream.on('error', reject);
      outStream.on('finish', resolve);
      reader.pipe(outStream);
    });

    const classified = classifyFile(exportName, spec.exportMime);
    const sha256 = hash.digest('hex');
    const thumbnailDataUrl =
      classified.category === 'IMAGE' && totalBytes > 0 && totalBytes <= MAX_IMAGE_THUMB_BYTES
        ? await generateThumbnailFromBuffer(await fsp.readFile(tempFile))
        : null;

    let sentMsgId: number | null = null;
    let preferUser = false;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (signal.aborted) throw new Error('Transfer cancelled');
      const handle = await telegramPool.acquireTransferWorker(userId, storageChannelId, {
        preferUser,
      });

      try {
        const uploadedFile = await handle.client.uploadFile({
          file: fs.createReadStream(tempFile),
          fileName: exportName,
          fileSize: totalBytes,
          fileMime: classified.normalizedMime,
          abortSignal: signal,
          progressCallback: (uploaded, total) => {
            const pct = total > 0 ? Math.min(99, Math.round((uploaded / total) * 100)) : 100;
            void prisma.transferJobItem
              .update({
                where: { id: item.id },
                data: { progressPercent: pct },
              })
              .catch(() => {});
          },
        });

        const sentMsg = await handle.client.sendMedia(
          handle.peer,
          InputMedia.document(uploadedFile, {
            fileName: exportName,
            fileMime: classified.normalizedMime,
          }),
          {
            caption: `#televault import:gdrive-export name:${exportName}`,
            silent: true,
          },
        );
        sentMsgId = sentMsg.id;
        break;
      } catch (err) {
        const floodWait = getFloodWaitSeconds(err);
        if (floodWait !== null && handle.kind === 'bot' && handle.botWorkerId) {
          await telegramPool.reportFloodWait(handle.botWorkerId, floodWait);
          preferUser = true;
          continue;
        }
        if (attempt >= 2) throw err;
      } finally {
        handle.release();
      }
    }

    if (sentMsgId === null) {
      throw new Error(`Failed uploading exported ${exportName} to Telegram`);
    }

    const sizeBig = BigInt(totalBytes);
    const created = await prisma.file.create({
      data: {
        userId,
        storageChannelId,
        folderId: item.targetFolderId,
        name: exportName,
        extension: classified.extension,
        mimeType: classified.normalizedMime,
        category: classified.category,
        sizeBytes: sizeBig,
        sha256,
        thumbnailDataUrl,
        parts: {
          create:
            sizeBig > 0n
              ? [
                  {
                    partIndex: 0,
                    telegramMessageId: sentMsgId,
                    sizeBytes: sizeBig,
                    offsetStart: 0n,
                    offsetEnd: sizeBig - 1n,
                  },
                ]
              : [],
        },
      },
      select: { id: true, sizeBytes: true },
    });

    return { fileId: created.id, sizeBytes: created.sizeBytes };
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runTransferJob(jobId: string): Promise<void> {
  const ac = new AbortController();
  activeJobAborters.set(jobId, ac);

  try {
    const job = await prisma.transferJob.findUnique({
      where: { id: jobId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    if (!job) return;

    await prisma.transferJob.update({
      where: { id: jobId },
      data: { status: 'RUNNING' },
    });

    let completedFiles = 0;
    let failedFiles = 0;
    let transferredBytes = 0n;

    for (const item of job.items) {
      if (ac.signal.aborted) {
        await prisma.transferJobItem.updateMany({
          where: { jobId, status: { in: ['PENDING', 'TRANSFERRING'] } },
          data: { status: 'CANCELLED', error: 'Cancelled by user' },
        });
        await prisma.transferJob.update({
          where: { id: jobId },
          data: {
            status: 'CANCELLED',
            currentFileName: null,
            completedFiles,
            failedFiles,
            transferredBytes,
          },
        });
        return;
      }

      await prisma.transferJob.update({
        where: { id: jobId },
        data: { currentFileName: item.name },
      });
      await prisma.transferJobItem.update({
        where: { id: item.id },
        data: { status: 'TRANSFERRING', progressPercent: 0 },
      });

      try {
        const result = isGoogleWorkspaceFile(item.mimeType)
          ? await transferWorkspaceExportFromGoogle({
              userId: job.userId,
              storageChannelId: job.storageChannelId,
              item,
              signal: ac.signal,
            })
          : await transferBinaryFileFromGoogle({
              userId: job.userId,
              storageChannelId: job.storageChannelId,
              item,
              jobId,
              completedBytesBefore: transferredBytes,
              signal: ac.signal,
            });

        completedFiles += 1;
        transferredBytes += result.sizeBytes;

        await prisma.transferJobItem.update({
          where: { id: item.id },
          data: {
            status: 'COMPLETED',
            progressPercent: 100,
            sizeBytes: result.sizeBytes,
            televaultFileId: result.fileId,
          },
        });
        await prisma.transferJob.update({
          where: { id: jobId },
          data: {
            completedFiles,
            transferredBytes,
          },
        });
      } catch (err) {
        if (ac.signal.aborted) {
          await prisma.transferJobItem.updateMany({
            where: { jobId, status: { in: ['PENDING', 'TRANSFERRING'] } },
            data: { status: 'CANCELLED', error: 'Cancelled by user' },
          });
          await prisma.transferJob.update({
            where: { id: jobId },
            data: {
              status: 'CANCELLED',
              currentFileName: null,
              completedFiles,
              failedFiles,
              transferredBytes,
            },
          });
          return;
        }

        failedFiles += 1;
        await prisma.transferJobItem.update({
          where: { id: item.id },
          data: {
            status: 'FAILED',
            error: formatTelegramError(err),
          },
        });
        await prisma.transferJob.update({
          where: { id: jobId },
          data: { failedFiles },
        });
      }
    }

    const finalStatus =
      completedFiles === 0 && failedFiles > 0 ? 'FAILED' : 'COMPLETED';

    await prisma.transferJob.update({
      where: { id: jobId },
      data: {
        status: finalStatus,
        currentFileName: null,
        completedFiles,
        failedFiles,
        transferredBytes,
      },
    });
  } catch (err) {
    await prisma.transferJob
      .update({
        where: { id: jobId },
        data: {
          status: 'FAILED',
          currentFileName: null,
          error: formatTelegramError(err),
        },
      })
      .catch(() => {});
  } finally {
    activeJobAborters.delete(jobId);
  }
}

export async function pingColabWorker(
  url: string,
  secret: string,
): Promise<{ online: boolean; version?: string }> {
  try {
    const res = await fetch(`${url}/health`, {
      headers: { 'X-Worker-Secret': secret },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { online: false };
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      service?: string;
      version?: string;
    } | null;
    if (!json || json.ok !== true || json.service !== 'televault-colab-worker') {
      return { online: false };
    }
    return { online: true, version: json.version };
  } catch {
    return { online: false };
  }
}

async function resolveColabTelegramCredentials(userId: string, storageChannelId: string): Promise<{
  apiId: number;
  apiHash: string;
  channelId: string;
  accessHash: string;
  sessionString?: string;
  botToken?: string;
}> {
  const env = getEnv();
  const { apiId, apiHash } = requireTelegramCreds(env);
  const masterKey = requireMasterKey(env);

  const channel = await prisma.storageChannel.findFirst({
    where: { id: storageChannelId, userId },
  });
  if (!channel) {
    throw new Error('Storage channel not found');
  }

  // Prefer an active BotWorker so user's personal MTProto session stays on the server
  const botAccess = await prisma.botChannelAccess.findFirst({
    where: {
      storageChannelId: channel.id,
      botWorker: {
        userId,
        isActive: true,
        OR: [{ floodWaitUntil: null }, { floodWaitUntil: { lte: new Date() } }],
      },
    },
    include: { botWorker: true },
    orderBy: { botWorker: { lastUsedAt: 'asc' } },
  });

  if (botAccess) {
    const botToken = decryptSecret(botAccess.botWorker.encryptedToken, masterKey);
    const sessionString = botAccess.botWorker.encryptedSess
      ? decryptSecret(botAccess.botWorker.encryptedSess, masterKey)
      : undefined;
    return {
      apiId,
      apiHash,
      channelId: channel.telegramChannelId.toString(),
      accessHash: botAccess.botAccessHash,
      sessionString,
      botToken,
    };
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  return {
    apiId,
    apiHash,
    channelId: channel.telegramChannelId.toString(),
    accessHash: channel.accessHash,
    sessionString: decryptSecret(user.encryptedSession, masterKey),
  };
}

export async function startGoogleTransferJob(
  userId: string,
  input: {
    items: Array<{ id: string; name: string; mimeType: string; sizeBytes?: string }>;
    targetFolderId: string | null;
    storageChannelId?: string;
    useColabWorker?: boolean;
  },
  callbackBaseUrl: string,
): Promise<TransferJobDto> {
  const channel = input.storageChannelId
    ? await prisma.storageChannel.findFirst({
        where: { id: input.storageChannelId, userId },
      })
    : await prisma.storageChannel.findFirst({
        where: { userId },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      });

  if (!channel) {
    throw new Error('Configure a Telegram storage channel before importing from Google Drive');
  }

  if (input.targetFolderId) {
    const folder = await prisma.folder.findFirst({
      where: { id: input.targetFolderId, userId, trashedAt: null },
    });
    if (!folder) {
      throw new Error('Target TeleVault folder not found');
    }
  }

  const env = getEnv();
  const googleAccount = await prisma.googleDriveAccount.findUnique({ where: { userId } });
  const hasColabConfig = Boolean(
    googleAccount?.colabWorkerUrl && googleAccount?.encryptedColabSecret,
  );
  const useColab = input.useColabWorker !== false && hasColabConfig;

  let colabCreds: { url: string; secret: string } | null = null;
  if (useColab && googleAccount?.colabWorkerUrl && googleAccount?.encryptedColabSecret) {
    const secret = decryptSecret(googleAccount.encryptedColabSecret, requireMasterKey(env));
    const health = await pingColabWorker(googleAccount.colabWorkerUrl, secret);
    if (!health.online) {
      throw new Error(
        'Your Colab Turbo Worker is offline. Re-run the Colab notebook cell and paste the new link, or uncheck Colab mode.',
      );
    }
    colabCreds = { url: googleAccount.colabWorkerUrl, secret };
  }

  const accessToken = await getValidGoogleAccessToken(userId);
  const expandedFiles = await expandGoogleSelection(
    userId,
    accessToken,
    input.items,
    input.targetFolderId,
  );

  if (expandedFiles.length === 0) {
    throw new Error('No transferable files found in your selection');
  }

  const totalBytes = expandedFiles.reduce((acc, f) => acc + f.sizeBytes, 0n);

  const job = await prisma.transferJob.create({
    data: {
      userId,
      storageChannelId: channel.id,
      targetFolderId: input.targetFolderId,
      workerMode: colabCreds ? 'COLAB' : 'SERVER',
      status: 'QUEUED',
      totalFiles: expandedFiles.length,
      totalBytes,
      items: {
        create: expandedFiles.map((f) => ({
          googleFileId: f.googleFileId,
          name: f.name,
          mimeType: f.mimeType,
          sizeBytes: f.sizeBytes,
          targetFolderId: f.targetFolderId,
          status: 'PENDING',
        })),
      },
    },
    include: { items: { orderBy: { createdAt: 'asc' } } },
  });

  if (colabCreds) {
    try {
      const telegram = await resolveColabTelegramCredentials(userId, channel.id);
      const callbackToken = await signWorkerCallbackJwt(
        { jobId: job.id, userId },
        requireJwtSecret(env),
      );

      const dispatchRes = await fetch(`${colabCreds.url}/jobs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Worker-Secret': colabCreds.secret,
        },
        body: JSON.stringify({
          jobId: job.id,
          callbackBaseUrl: callbackBaseUrl.replace(/\/+$/, ''),
          callbackToken,
          maxPartBytes: env.MAX_TELEGRAM_PART_BYTES,
          googleAccessToken: accessToken,
          telegram,
          items: job.items.map((it) => ({
            itemId: it.id,
            googleFileId: it.googleFileId,
            name: it.name,
            mimeType: it.mimeType,
            sizeBytes: it.sizeBytes.toString(),
          })),
        }),
        signal: AbortSignal.timeout(15000),
      });

      if (!dispatchRes.ok) {
        const errText = await dispatchRes.text().catch(() => '');
        throw new Error(`Colab worker rejected job (${dispatchRes.status}): ${errText.slice(0, 180)}`);
      }

      const runningJob = await prisma.transferJob.update({
        where: { id: job.id },
        data: { status: 'RUNNING' },
        include: { items: { orderBy: { createdAt: 'asc' } } },
      });
      return serializeTransferJob(runningJob);
    } catch (err) {
      await prisma.transferJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          error: err instanceof Error ? err.message : 'Failed to dispatch job to Colab worker',
        },
      });
      throw err;
    }
  }

  void runTransferJob(job.id);
  return serializeTransferJob(job);
}

export async function cancelGoogleTransferJob(userId: string, jobId: string): Promise<void> {
  const job = await prisma.transferJob.findFirst({
    where: { id: jobId, userId },
  });
  if (!job) {
    throw new Error('Transfer job not found');
  }

  if (job.workerMode === 'COLAB') {
    const account = await prisma.googleDriveAccount.findUnique({ where: { userId } });
    if (account?.colabWorkerUrl && account.encryptedColabSecret) {
      try {
        const secret = decryptSecret(account.encryptedColabSecret, requireMasterKey(getEnv()));
        await fetch(`${account.colabWorkerUrl}/jobs/${encodeURIComponent(jobId)}/cancel`, {
          method: 'POST',
          headers: { 'X-Worker-Secret': secret },
          signal: AbortSignal.timeout(5000),
        });
      } catch {
        // Proceed with DB cancellation even if Colab tab already closed
      }
    }
  }

  const controller = activeJobAborters.get(jobId);
  if (controller) {
    controller.abort();
  } else if (job.status === 'QUEUED' || job.status === 'RUNNING') {
    await prisma.$transaction([
      prisma.transferJobItem.updateMany({
        where: { jobId, status: { in: ['PENDING', 'TRANSFERRING'] } },
        data: { status: 'CANCELLED', error: 'Cancelled by user' },
      }),
      prisma.transferJob.update({
        where: { id: jobId },
        data: { status: 'CANCELLED', currentFileName: null },
      }),
    ]);
  }
}

export async function handleWorkerCallbackEvent(
  jobId: string,
  userId: string,
  event:
    | {
        type: 'progress';
        itemId: string;
        itemName?: string;
        progressPercent: number;
        itemBytesDone?: string;
      }
    | {
        type: 'item_complete';
        itemId: string;
        fileName: string;
        mimeType: string;
        sizeBytes: string;
        sha256?: string | null;
        parts: Array<{
          partIndex: number;
          telegramMessageId: number;
          sizeBytes: string;
          offsetStart: string;
          offsetEnd: string;
        }>;
      }
    | {
        type: 'item_failed';
        itemId: string;
        error: string;
      }
    | {
        type: 'job_finish';
        status: 'COMPLETED' | 'FAILED' | 'CANCELLED';
        error?: string;
      },
): Promise<void> {
  const job = await prisma.transferJob.findFirst({
    where: { id: jobId, userId },
  });
  if (!job) {
    throw new Error('Transfer job not found');
  }

  if (event.type === 'progress') {
    const clampedPct = Math.max(0, Math.min(99, Math.round(event.progressPercent)));
    await prisma.transferJobItem.updateMany({
      where: { id: event.itemId, jobId },
      data: { status: 'TRANSFERRING', progressPercent: clampedPct },
    });

    const completedAgg = await prisma.transferJobItem.aggregate({
      where: { jobId, status: 'COMPLETED' },
      _sum: { sizeBytes: true },
    });
    const baseBytes = completedAgg._sum.sizeBytes ?? 0n;
    const activeBytes = event.itemBytesDone ? BigInt(event.itemBytesDone) : 0n;

    await prisma.transferJob.update({
      where: { id: jobId },
      data: {
        status: 'RUNNING',
        ...(event.itemName ? { currentFileName: event.itemName } : {}),
        transferredBytes: baseBytes + activeBytes,
      },
    });
    return;
  }

  if (event.type === 'item_complete') {
    const item = await prisma.transferJobItem.findFirst({
      where: { id: event.itemId, jobId },
    });
    if (!item || item.status === 'COMPLETED') return;

    const totalSize = BigInt(event.sizeBytes);
    const classified = classifyFile(event.fileName, event.mimeType);

    await prisma.$transaction(async (tx) => {
      const createdFile = await tx.file.create({
        data: {
          userId,
          storageChannelId: job.storageChannelId,
          folderId: item.targetFolderId,
          name: event.fileName,
          extension: classified.extension,
          mimeType: classified.normalizedMime,
          category: classified.category,
          sizeBytes: totalSize,
          sha256: event.sha256 ?? null,
          parts: {
            create: event.parts.map((p) => ({
              partIndex: p.partIndex,
              telegramMessageId: p.telegramMessageId,
              sizeBytes: BigInt(p.sizeBytes),
              offsetStart: BigInt(p.offsetStart),
              offsetEnd: BigInt(p.offsetEnd),
            })),
          },
        },
        select: { id: true },
      });

      await tx.transferJobItem.update({
        where: { id: item.id },
        data: {
          status: 'COMPLETED',
          progressPercent: 100,
          sizeBytes: totalSize,
          televaultFileId: createdFile.id,
        },
      });

      const [completedCount, sumRes] = await Promise.all([
        tx.transferJobItem.count({ where: { jobId, status: 'COMPLETED' } }),
        tx.transferJobItem.aggregate({
          where: { jobId, status: 'COMPLETED' },
          _sum: { sizeBytes: true },
        }),
      ]);

      await tx.transferJob.update({
        where: { id: jobId },
        data: {
          completedFiles: completedCount,
          transferredBytes: sumRes._sum.sizeBytes ?? 0n,
        },
      });
    });
    return;
  }

  if (event.type === 'item_failed') {
    await prisma.transferJobItem.updateMany({
      where: { id: event.itemId, jobId },
      data: { status: 'FAILED', error: event.error.slice(0, 500) },
    });
    const failedCount = await prisma.transferJobItem.count({
      where: { jobId, status: 'FAILED' },
    });
    await prisma.transferJob.update({
      where: { id: jobId },
      data: { failedFiles: failedCount },
    });
    return;
  }

  if (event.type === 'job_finish') {
    const [completedCount, failedCount, sumRes] = await Promise.all([
      prisma.transferJobItem.count({ where: { jobId, status: 'COMPLETED' } }),
      prisma.transferJobItem.count({ where: { jobId, status: 'FAILED' } }),
      prisma.transferJobItem.aggregate({
        where: { jobId, status: 'COMPLETED' },
        _sum: { sizeBytes: true },
      }),
    ]);

    if (event.status === 'CANCELLED') {
      await prisma.transferJobItem.updateMany({
        where: { jobId, status: { in: ['PENDING', 'TRANSFERRING'] } },
        data: { status: 'CANCELLED', error: 'Cancelled by user' },
      });
    }

    await prisma.transferJob.update({
      where: { id: jobId },
      data: {
        status: event.status,
        currentFileName: null,
        completedFiles: completedCount,
        failedFiles: failedCount,
        transferredBytes: sumRes._sum.sizeBytes ?? 0n,
        ...(event.error ? { error: event.error.slice(0, 500) } : {}),
      },
    });
  }
}
