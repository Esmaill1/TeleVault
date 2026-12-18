import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { InputMedia, Long, MemoryStorage, TelegramClient, tl } from '@mtcute/node';

const VERSION = '1.0.0';
const PORT = Number(process.env.WORKER_PORT || 8787);
const WORKER_SECRET = process.env.WORKER_SECRET || '';

if (!WORKER_SECRET || WORKER_SECRET.length < 16) {
  console.error('WORKER_SECRET env var (>= 16 chars) is required.');
  process.exit(1);
}

const WORKSPACE_EXPORTS = {
  'application/vnd.google-apps.document': {
    exportMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extension: 'docx',
  },
  'application/vnd.google-apps.spreadsheet': {
    exportMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extension: 'xlsx',
  },
  'application/vnd.google-apps.presentation': {
    exportMime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    extension: 'pptx',
  },
  'application/vnd.google-apps.drawing': {
    exportMime: 'image/png',
    extension: 'png',
  },
  'application/vnd.google-apps.script': {
    exportMime: 'application/vnd.google-apps.script+json',
    extension: 'json',
  },
};

const activeJobs = new Map();

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 8 * 1024 * 1024) {
      throw new Error('Request payload too large');
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function postCallbackWithRetry(url, token, body) {
  const delays = [2000, 4000, 8000, 15000, 20000];
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
      if (res.ok) return await res.json().catch(() => ({ ok: true }));
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        const msg = await res.text().catch(() => '');
        throw new Error(`Callback rejected (${res.status}): ${msg}`);
      }
    } catch (err) {
      if (attempt === delays.length) throw err;
    }
    await new Promise((r) => setTimeout(r, delays[attempt]));
  }
}

async function refreshGoogleToken(callbackBaseUrl, callbackToken) {
  const res = await postCallbackWithRetry(
    `${callbackBaseUrl}/api/integrations/google/worker-callback/refresh-token`,
    callbackToken,
    {},
  );
  if (!res?.accessToken) {
    throw new Error('Could not refresh Google access token');
  }
  return res.accessToken;
}

function getFloodWaitSeconds(err) {
  if (tl.RpcError.is(err, 'FLOOD_WAIT_%d') || tl.RpcError.is(err, 'FLOOD_PREMIUM_WAIT_%d')) {
    return err.seconds;
  }
  return null;
}

function normalizeExportFileName(name, extension) {
  const ext = extension.replace(/^\./, '').toLowerCase();
  return name.toLowerCase().endsWith(`.${ext}`) ? name : `${name}.${ext}`;
}

async function runJob(manifest) {
  const ac = new AbortController();
  activeJobs.set(manifest.jobId, ac);

  const eventUrl = `${manifest.callbackBaseUrl}/api/integrations/google/worker-callback/event`;
  let googleAccessToken = manifest.googleAccessToken;

  const tg = new TelegramClient({
    apiId: Number(manifest.telegram.apiId),
    apiHash: manifest.telegram.apiHash,
    storage: new MemoryStorage(),
    disableUpdates: true,
  });

  try {
    if (manifest.telegram.sessionString) {
      await tg.start({ session: manifest.telegram.sessionString });
    } else if (manifest.telegram.botToken) {
      await tg.start({ botToken: manifest.telegram.botToken });
    } else {
      throw new Error('No Telegram credential provided to worker');
    }

    const peer = {
      _: 'inputPeerChannel',
      channelId: Number(manifest.telegram.channelId),
      accessHash: Long.fromString(String(manifest.telegram.accessHash)),
    };

    const maxPartBytes = BigInt(manifest.maxPartBytes || 2093796556);
    let completedCount = 0;
    let failedCount = 0;

    for (const item of manifest.items) {
      if (ac.signal.aborted) {
        await postCallbackWithRetry(eventUrl, manifest.callbackToken, {
          type: 'job_finish',
          status: 'CANCELLED',
        }).catch(() => {});
        return;
      }

      let lastProgressAt = 0;
      const emitProgress = (progressPercent, itemBytesDone) => {
        const now = Date.now();
        if (now - lastProgressAt < 1500 && progressPercent < 99) return;
        lastProgressAt = now;
        void fetch(eventUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${manifest.callbackToken}`,
          },
          body: JSON.stringify({
            type: 'progress',
            itemId: item.itemId,
            itemName: item.name,
            progressPercent,
            itemBytesDone: String(itemBytesDone),
          }),
        }).catch(() => {});
      };

      emitProgress(0, 0);

      try {
        const exportSpec = WORKSPACE_EXPORTS[item.mimeType];
        const isWorkspaceGeneric =
          item.mimeType.startsWith('application/vnd.google-apps.') &&
          item.mimeType !== 'application/vnd.google-apps.folder';

        if (isWorkspaceGeneric && !exportSpec) {
          throw new Error(`Unsupported Google Workspace format: ${item.mimeType}`);
        }

        if (exportSpec) {
          const exportName = normalizeExportFileName(item.name, exportSpec.extension);
          const tempPath = path.join('/tmp', `tv-export-${item.itemId}.bin`);
          try {
            let gRes = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.googleFileId)}/export?mimeType=${encodeURIComponent(exportSpec.exportMime)}&supportsAllDrives=true`,
              {
                headers: { Authorization: `Bearer ${googleAccessToken}` },
                signal: ac.signal,
              },
            );
            if (gRes.status === 401) {
              googleAccessToken = await refreshGoogleToken(
                manifest.callbackBaseUrl,
                manifest.callbackToken,
              );
              gRes = await fetch(
                `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.googleFileId)}/export?mimeType=${encodeURIComponent(exportSpec.exportMime)}&supportsAllDrives=true`,
                {
                  headers: { Authorization: `Bearer ${googleAccessToken}` },
                  signal: ac.signal,
                },
              );
            }
            if (!gRes.ok || !gRes.body) {
              throw new Error(`Google Drive export failed (${gRes.status})`);
            }

            const hash = crypto.createHash('sha256');
            const outStream = fs.createWriteStream(tempPath);
            const reader = Readable.fromWeb(gRes.body);
            let totalBytes = 0;

            await new Promise((resolve, reject) => {
              reader.on('data', (chunk) => {
                totalBytes += chunk.length;
                hash.update(chunk);
              });
              reader.on('error', reject);
              outStream.on('error', reject);
              outStream.on('finish', resolve);
              reader.pipe(outStream);
            });

            let sentMsgId = null;
            for (let attempt = 0; attempt < 3; attempt += 1) {
              if (ac.signal.aborted) throw new Error('Transfer cancelled');
              try {
                const uploadedFile = await tg.uploadFile({
                  file: fs.createReadStream(tempPath),
                  fileName: exportName,
                  fileSize: totalBytes,
                  fileMime: exportSpec.exportMime,
                  abortSignal: ac.signal,
                  progressCallback: (uploaded, total) => {
                    const pct = total > 0 ? Math.min(99, Math.round((uploaded / total) * 100)) : 99;
                    emitProgress(pct, uploaded);
                  },
                });
                const sent = await tg.sendMedia(
                  peer,
                  InputMedia.document(uploadedFile, {
                    fileName: exportName,
                    fileMime: exportSpec.exportMime,
                  }),
                  {
                    caption: `#televault colab-export name:${exportName}`,
                    silent: true,
                  },
                );
                sentMsgId = sent.id;
                break;
              } catch (err) {
                const waitSec = getFloodWaitSeconds(err);
                if (waitSec !== null && attempt < 2) {
                  await new Promise((r) => setTimeout(r, (waitSec + 1) * 1000));
                  continue;
                }
                if (attempt >= 2) throw err;
              }
            }

            const sizeBig = BigInt(totalBytes);
            await postCallbackWithRetry(eventUrl, manifest.callbackToken, {
              type: 'item_complete',
              itemId: item.itemId,
              fileName: exportName,
              mimeType: exportSpec.exportMime,
              sizeBytes: sizeBig.toString(),
              sha256: hash.digest('hex'),
              parts:
                sizeBig > 0n
                  ? [
                      {
                        partIndex: 0,
                        telegramMessageId: sentMsgId,
                        sizeBytes: sizeBig.toString(),
                        offsetStart: '0',
                        offsetEnd: (sizeBig - 1n).toString(),
                      },
                    ]
                  : [],
            });
            completedCount += 1;
          } finally {
            await fsp.rm(tempPath, { force: true }).catch(() => {});
          }
          continue;
        }

        // Binary Google Drive file: fetch latest size metadata and stream part-by-part
        let metaRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.googleFileId)}?fields=id,name,mimeType,size&supportsAllDrives=true`,
          {
            headers: { Authorization: `Bearer ${googleAccessToken}` },
            signal: ac.signal,
          },
        );
        if (metaRes.status === 401) {
          googleAccessToken = await refreshGoogleToken(
            manifest.callbackBaseUrl,
            manifest.callbackToken,
          );
          metaRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.googleFileId)}?fields=id,name,mimeType,size&supportsAllDrives=true`,
            {
              headers: { Authorization: `Bearer ${googleAccessToken}` },
              signal: ac.signal,
            },
          );
        }
        const meta = await metaRes.json().catch(() => ({}));
        const totalSize = meta.size ? BigInt(meta.size) : BigInt(item.sizeBytes || '0');
        const mimeType = meta.mimeType || item.mimeType || 'application/octet-stream';
        const totalParts =
          totalSize === 0n ? 0 : Number((totalSize + maxPartBytes - 1n) / maxPartBytes);

        const parts = [];
        let singlePartSha256 = null;

        for (let partIndex = 0; partIndex < totalParts; partIndex += 1) {
          if (ac.signal.aborted) throw new Error('Transfer cancelled');

          const offsetStart = BigInt(partIndex) * maxPartBytes;
          const remaining = totalSize - offsetStart;
          const partSize = remaining > maxPartBytes ? maxPartBytes : remaining;
          const offsetEnd = offsetStart + partSize - 1n;
          const partFileName =
            totalParts === 1
              ? item.name
              : `${item.name}.part${String(partIndex + 1).padStart(3, '0')}`;

          let sentMsgId = null;

          for (let attempt = 0; attempt < 3; attempt += 1) {
            if (ac.signal.aborted) throw new Error('Transfer cancelled');

            const dlUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.googleFileId)}?alt=media&acknowledgeAbuse=true&supportsAllDrives=true`;
            let gRes = await fetch(dlUrl, {
              headers: {
                Authorization: `Bearer ${googleAccessToken}`,
                Range: `bytes=${offsetStart.toString()}-${offsetEnd.toString()}`,
              },
              signal: ac.signal,
            });

            if (gRes.status === 401) {
              googleAccessToken = await refreshGoogleToken(
                manifest.callbackBaseUrl,
                manifest.callbackToken,
              );
              gRes = await fetch(dlUrl, {
                headers: {
                  Authorization: `Bearer ${googleAccessToken}`,
                  Range: `bytes=${offsetStart.toString()}-${offsetEnd.toString()}`,
                },
                signal: ac.signal,
              });
            }

            if (!gRes.ok || !gRes.body) {
              const errBody = await gRes.text().catch(() => '');
              throw new Error(`Google download failed (${gRes.status}): ${errBody.slice(0, 140)}`);
            }

            const partHash = crypto.createHash('sha256');
            const nodeSource = Readable.fromWeb(gRes.body);
            const tap = new Transform({
              transform(chunk, _enc, cb) {
                partHash.update(chunk);
                cb(null, chunk);
              },
            });
            nodeSource.on('error', (err) => tap.destroy(err));
            const stream = nodeSource.pipe(tap);

            try {
              const uploadedFile = await tg.uploadFile({
                file: stream,
                fileName: partFileName,
                fileSize: Number(partSize),
                fileMime: mimeType,
                abortSignal: ac.signal,
                progressCallback: (uploaded) => {
                  const done = offsetStart + BigInt(uploaded);
                  const pct = totalSize > 0n ? Math.min(99, Number((done * 100n) / totalSize)) : 99;
                  emitProgress(pct, done.toString());
                },
              });

              const sentMsg = await tg.sendMedia(
                peer,
                InputMedia.document(uploadedFile, {
                  fileName: partFileName,
                  fileMime: mimeType,
                }),
                {
                  caption: `#televault colab part:${partIndex + 1}/${totalParts} name:${item.name}`,
                  silent: true,
                },
              );
              sentMsgId = sentMsg.id;
              if (totalParts === 1) {
                singlePartSha256 = partHash.digest('hex');
              }
              break;
            } catch (err) {
              const waitSec = getFloodWaitSeconds(err);
              if (waitSec !== null && attempt < 2) {
                await new Promise((r) => setTimeout(r, (waitSec + 1) * 1000));
                continue;
              }
              if (attempt >= 2) throw err;
            }
          }

          if (sentMsgId === null) {
            throw new Error(`Failed uploading part ${partIndex + 1} of ${item.name}`);
          }

          parts.push({
            partIndex,
            telegramMessageId: sentMsgId,
            sizeBytes: partSize.toString(),
            offsetStart: offsetStart.toString(),
            offsetEnd: offsetEnd.toString(),
          });
        }

        if (totalSize === 0n) {
          singlePartSha256 = crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex');
        }

        await postCallbackWithRetry(eventUrl, manifest.callbackToken, {
          type: 'item_complete',
          itemId: item.itemId,
          fileName: item.name,
          mimeType,
          sizeBytes: totalSize.toString(),
          sha256: singlePartSha256,
          parts,
        });
        completedCount += 1;
        console.log(`[job ${manifest.jobId}] Transferred: ${item.name} (${totalSize.toString()} B)`);
      } catch (err) {
        if (ac.signal.aborted) {
          await postCallbackWithRetry(eventUrl, manifest.callbackToken, {
            type: 'job_finish',
            status: 'CANCELLED',
          }).catch(() => {});
          return;
        }
        failedCount += 1;
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[job ${manifest.jobId}] Failed ${item.name}: ${msg}`);
        await postCallbackWithRetry(eventUrl, manifest.callbackToken, {
          type: 'item_failed',
          itemId: item.itemId,
          error: msg,
        }).catch(() => {});
      }
    }

    const finalStatus = completedCount === 0 && failedCount > 0 ? 'FAILED' : 'COMPLETED';
    await postCallbackWithRetry(eventUrl, manifest.callbackToken, {
      type: 'job_finish',
      status: finalStatus,
    }).catch(() => {});
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[job ${manifest.jobId}] Fatal error: ${msg}`);
    await postCallbackWithRetry(eventUrl, manifest.callbackToken, {
      type: 'job_finish',
      status: 'FAILED',
      error: msg,
    }).catch(() => {});
  } finally {
    activeJobs.delete(manifest.jobId);
    await tg.destroy().catch(() => {});
  }
}

const server = http.createServer(async (req, res) => {
  const providedSecret = String(req.headers['x-worker-secret'] || '');
  if (!timingSafeEqualStr(providedSecret, WORKER_SECRET)) {
    sendJson(res, 401, { error: 'Unauthorized worker secret' });
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && reqUrl.pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      service: 'televault-colab-worker',
      version: VERSION,
      activeJobs: [...activeJobs.keys()],
    });
    return;
  }

  if (req.method === 'POST' && reqUrl.pathname === '/jobs') {
    try {
      const manifest = await readJsonBody(req);
      if (!manifest?.jobId || !manifest?.callbackBaseUrl || !manifest?.callbackToken || !Array.isArray(manifest?.items)) {
        sendJson(res, 400, { error: 'Invalid job manifest' });
        return;
      }
      if (activeJobs.has(manifest.jobId)) {
        sendJson(res, 200, { ok: true, alreadyRunning: true });
        return;
      }
      console.log(`[job ${manifest.jobId}] Accepted ${manifest.items.length} file(s) from TeleVault.`);
      void runJob(manifest);
      sendJson(res, 202, { ok: true, jobId: manifest.jobId });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Bad request' });
    }
    return;
  }

  const cancelMatch = /^\/jobs\/([^/]+)\/cancel$/.exec(reqUrl.pathname);
  if (req.method === 'POST' && cancelMatch) {
    const jobId = decodeURIComponent(cancelMatch[1]);
    const ac = activeJobs.get(jobId);
    if (ac) {
      ac.abort();
      sendJson(res, 200, { ok: true, cancelling: true });
    } else {
      sendJson(res, 200, { ok: true, cancelling: false });
    }
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`TeleVault Colab Turbo Worker v${VERSION} listening on 127.0.0.1:${PORT}`);
});
