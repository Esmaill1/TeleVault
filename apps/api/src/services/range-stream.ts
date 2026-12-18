import { Readable } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { File, FilePart, StorageChannel } from '@televault/db';
import { parseRangeHeader, planPartSlices } from '@televault/shared';
import { telegramPool } from '../telegram/client-pool.js';
import { getFloodWaitSeconds, isFileReferenceExpired } from '../telegram/peer-helpers.js';

export type StreamableFile = File & {
  parts: FilePart[];
  storageChannel: StorageChannel;
};

function sanitizeContentDispositionName(fileName: string): string {
  return fileName.replace(/["\\\r\n]/g, '_');
}

export async function streamFileRange(params: {
  userId: string;
  file: StreamableFile;
  rangeHeader: string | undefined;
  disposition: 'inline' | 'attachment';
  req: FastifyRequest;
  reply: FastifyReply;
}): Promise<void> {
  const { userId, file, rangeHeader, disposition, req, reply } = params;
  const totalSize = file.sizeBytes;

  if (totalSize === 0n) {
    const safeName = sanitizeContentDispositionName(file.name);
    const encodedName = encodeURIComponent(file.name);
    reply
      .code(200)
      .header('Content-Type', file.mimeType || 'application/octet-stream')
      .header('Content-Length', '0')
      .header('Accept-Ranges', 'bytes')
      .header('Content-Disposition', `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodedName}`)
      .send(Buffer.alloc(0));
    return;
  }

  const parsedRange = parseRangeHeader(rangeHeader, totalSize);
  if (parsedRange === 'INVALID') {
    reply
      .code(416)
      .header('Content-Range', `bytes */${totalSize.toString()}`)
      .send({ error: 'Range Not Satisfiable' });
    return;
  }

  const slices = planPartSlices(file.parts, parsedRange.start, parsedRange.end);
  if (slices.length === 0) {
    reply.code(500).send({ error: 'File parts are missing or corrupted in database' });
    return;
  }

  const contentLength = parsedRange.end - parsedRange.start + 1n;
  const safeName = sanitizeContentDispositionName(file.name);
  const encodedName = encodeURIComponent(file.name);

  reply.header('Content-Type', file.mimeType || 'application/octet-stream');
  reply.header('Accept-Ranges', 'bytes');
  reply.header('Content-Length', contentLength.toString());
  reply.header(
    'Content-Disposition',
    `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodedName}`,
  );
  reply.header('ETag', `"${file.id}-${file.updatedAt.getTime()}"`);
  reply.header('Cache-Control', 'private, max-age=300');

  if (parsedRange.isPartial) {
    reply.code(206);
    reply.header(
      'Content-Range',
      `bytes ${parsedRange.start.toString()}-${parsedRange.end.toString()}/${totalSize.toString()}`,
    );
  } else {
    reply.code(200);
  }

  const abortController = new AbortController();
  const onClose = () => {
    abortController.abort();
  };
  req.raw.on('close', onClose);

  const channelIdStr = file.storageChannel.telegramChannelId.toString();

  async function* generateChunks(): AsyncGenerator<Buffer> {
    let handle = await telegramPool.acquireTransferWorker(userId, file.storageChannelId);

    try {
      for (const slice of slices) {
        if (abortController.signal.aborted) break;

        let emittedFromSlice = 0n;
        let attempt = 0;

        while (attempt < 2) {
          attempt += 1;
          try {
            const media = await telegramPool.resolveMessageMedia(
              handle,
              channelIdStr,
              slice.part.telegramMessageId,
              attempt > 1,
            );

            // Resume precisely if a retry occurs mid-slice
            const currentStartInPart = slice.partRelativeStart + emittedFromSlice;
            const alignedOffset = (currentStartInPart / 4096n) * 4096n;
            const trimStart = currentStartInPart - alignedOffset;
            const remainingExact = slice.exactLength - emittedFromSlice;
            const rawSpan = trimStart + remainingExact;
            const rem = rawSpan % 4096n;
            const alignedLimit = rem === 0n ? rawSpan : rawSpan + (4096n - rem);

            let toSkip = Number(trimStart);
            let remaining = Number(remainingExact);

            const iterable = handle.client.downloadAsIterable(media, {
              offset: Number(alignedOffset),
              limit: Number(alignedLimit),
              partSize: 512,
              abortSignal: abortController.signal,
            });

            for await (const rawChunk of iterable) {
              if (abortController.signal.aborted || remaining <= 0) break;

              let chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);

              if (toSkip > 0) {
                if (chunk.length <= toSkip) {
                  toSkip -= chunk.length;
                  continue;
                }
                chunk = chunk.subarray(toSkip);
                toSkip = 0;
              }

              if (chunk.length > remaining) {
                chunk = chunk.subarray(0, remaining);
              }

              if (chunk.length > 0) {
                remaining -= chunk.length;
                emittedFromSlice += BigInt(chunk.length);
                yield chunk;
              }
            }

            break; // slice succeeded
          } catch (err) {
            if (abortController.signal.aborted) return;

            const floodWait = getFloodWaitSeconds(err);
            if (floodWait !== null && handle.kind === 'bot' && handle.botWorkerId) {
              await telegramPool.reportFloodWait(handle.botWorkerId, floodWait);
              handle.release();
              handle = await telegramPool.acquireTransferWorker(userId, file.storageChannelId, {
                preferUser: true,
              });
              continue;
            }

            if (isFileReferenceExpired(err) && attempt < 2) {
              continue;
            }
            throw err;
          }
        }
      }
    } finally {
      req.raw.off('close', onClose);
      handle.release();
    }
  }

  const nodeStream = Readable.from(generateChunks());
  await reply.send(nodeStream);
}
