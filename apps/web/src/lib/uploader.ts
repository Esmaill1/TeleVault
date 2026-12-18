import type { FileDto } from '@televault/shared';
import { api, getApiBase, getStoredToken } from './api';

export type UploadTaskPhase =
  | 'QUEUED'
  | 'UPLOADING_CHUNKS'
  | 'SYNCING_TELEGRAM'
  | 'PAUSED'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface UploadTaskItem {
  id: string;
  uploadId?: string;
  file: File;
  folderId: string | null;
  phase: UploadTaskPhase;
  chunkPercent: number;
  telegramPercent: number;
  currentPart: number;
  totalParts: number;
  speedBytesPerSec: number;
  error?: string;
  completedFile?: FileDto;
}

type Listener = (items: UploadTaskItem[]) => void;
type CompleteCallback = (file: FileDto, folderId: string | null) => void;

const MAX_CONCURRENT_FILES = 3;
const CHUNK_RETRY_LIMIT = 3;

export class UploadManager {
  private items: UploadTaskItem[] = [];
  private listeners = new Set<Listener>();
  private completeCallbacks = new Set<CompleteCallback>();
  private controllers = new Map<string, AbortController>();
  private pausedSet = new Set<string>();
  private activeCount = 0;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener([...this.items]);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onFileCompleted(cb: CompleteCallback): () => void {
    this.completeCallbacks.add(cb);
    return () => {
      this.completeCallbacks.delete(cb);
    };
  }

  private emit(): void {
    const snapshot = this.items.map((item) => ({ ...item }));
    for (const l of this.listeners) l(snapshot);
  }

  private updateItem(localId: string, patch: Partial<UploadTaskItem>): void {
    const idx = this.items.findIndex((x) => x.id === localId);
    if (idx === -1) return;
    this.items[idx] = { ...this.items[idx], ...patch };
    this.emit();
  }

  enqueue(files: File[], folderId: string | null): void {
    const newItems: UploadTaskItem[] = files.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      file,
      folderId,
      phase: 'QUEUED',
      chunkPercent: 0,
      telegramPercent: 0,
      currentPart: 0,
      totalParts: 0,
      speedBytesPerSec: 0,
    }));
    this.items = [...newItems, ...this.items];
    this.emit();
    this.pumpQueue();
  }

  pause(localId: string): void {
    const item = this.items.find((x) => x.id === localId);
    if (!item || item.phase !== 'UPLOADING_CHUNKS') return;
    this.pausedSet.add(localId);
    this.controllers.get(localId)?.abort();
    this.updateItem(localId, { phase: 'PAUSED', speedBytesPerSec: 0 });
  }

  resume(localId: string): void {
    const item = this.items.find((x) => x.id === localId);
    if (!item || (item.phase !== 'PAUSED' && item.phase !== 'FAILED')) return;
    this.pausedSet.delete(localId);
    this.updateItem(localId, { phase: 'QUEUED', error: undefined });
    this.pumpQueue();
  }

  cancel(localId: string): void {
    const item = this.items.find((x) => x.id === localId);
    if (!item) return;
    this.pausedSet.delete(localId);
    this.controllers.get(localId)?.abort();
    if (item.uploadId && item.phase !== 'COMPLETED') {
      void api.abortUpload(item.uploadId).catch(() => {});
    }
    this.updateItem(localId, { phase: 'CANCELLED', speedBytesPerSec: 0 });
  }

  clearFinished(): void {
    this.items = this.items.filter(
      (i) => i.phase !== 'COMPLETED' && i.phase !== 'CANCELLED',
    );
    this.emit();
  }

  private pumpQueue(): void {
    while (this.activeCount < MAX_CONCURRENT_FILES) {
      const next = this.items.find((x) => x.phase === 'QUEUED');
      if (!next) break;
      this.activeCount += 1;
      void this.runUpload(next.id).finally(() => {
        this.activeCount = Math.max(0, this.activeCount - 1);
        this.pumpQueue();
      });
    }
  }

  private async runUpload(localId: string): Promise<void> {
    const item = this.items.find((x) => x.id === localId);
    if (!item) return;

    const ac = new AbortController();
    this.controllers.set(localId, ac);

    try {
      this.updateItem(localId, { phase: 'UPLOADING_CHUNKS', error: undefined });

      let uploadId = item.uploadId;
      let chunkSize = 8 * 1024 * 1024;
      let totalChunks = 0;
      let receivedSet = new Set<number>();

      if (!uploadId) {
        const init = await api.initUpload({
          fileName: item.file.name,
          mimeType: item.file.type || 'application/octet-stream',
          totalSize: String(item.file.size),
          folderId: item.folderId,
        });
        uploadId = init.uploadId;
        chunkSize = init.chunkSize;
        totalChunks = init.totalChunks;
        receivedSet = new Set(init.receivedChunks);
        this.updateItem(localId, { uploadId });
      } else {
        totalChunks =
          item.file.size === 0 ? 0 : Math.ceil(item.file.size / chunkSize);
      }

      const startTime = Date.now();
      let uploadedBytes = receivedSet.size * chunkSize;

      for (let i = 0; i < totalChunks; i += 1) {
        if (ac.signal.aborted) return;
        if (receivedSet.has(i)) continue;

        const start = i * chunkSize;
        const end = Math.min(start + chunkSize, item.file.size);
        const blob = item.file.slice(start, end);

        let sent = false;
        let lastErr: Error | null = null;

        for (let attempt = 1; attempt <= CHUNK_RETRY_LIMIT; attempt += 1) {
          if (ac.signal.aborted) return;
          try {
            const token = getStoredToken();
            const headers: Record<string, string> = {
              'Content-Type': 'application/octet-stream',
            };
            if (token) {
              headers.Authorization = `Bearer ${token}`;
            }

            const res = await fetch(
              `${getApiBase()}/api/uploads/${uploadId}/chunk/${i}`,
              {
                method: 'PUT',
                body: blob,
                headers,
                credentials: 'include',
                signal: ac.signal,
              },
            );
            if (!res.ok) {
              const json = (await res.json().catch(() => ({}))) as { error?: string };
              throw new Error(json.error || `Chunk ${i} failed (${res.status})`);
            }
            sent = true;
            break;
          } catch (err) {
            if (ac.signal.aborted) return;
            lastErr = err instanceof Error ? err : new Error('Chunk upload failed');
            if (attempt < CHUNK_RETRY_LIMIT) {
              await new Promise((r) => setTimeout(r, attempt * 600));
            }
          }
        }

        if (!sent) {
          throw lastErr ?? new Error('Chunk upload failed');
        }

        uploadedBytes += end - start;
        const elapsedSec = Math.max(0.25, (Date.now() - startTime) / 1000);
        const chunkPercent = Math.min(100, Math.round(((i + 1) / totalChunks) * 100));

        this.updateItem(localId, {
          chunkPercent,
          speedBytesPerSec: uploadedBytes / elapsedSec,
        });
      }

      if (ac.signal.aborted) return;

      this.updateItem(localId, {
        chunkPercent: 100,
        phase: 'SYNCING_TELEGRAM',
        speedBytesPerSec: 0,
      });

      await api.completeUpload(uploadId);

      // Poll Telegram upload status until finished
      while (!ac.signal.aborted) {
        const st = await api.getUploadStatus(uploadId);
        if (st.phase === 'COMPLETED' && st.file) {
          this.updateItem(localId, {
            phase: 'COMPLETED',
            telegramPercent: 100,
            currentPart: st.totalParts,
            totalParts: st.totalParts,
            completedFile: st.file,
          });
          for (const cb of this.completeCallbacks) {
            cb(st.file, item.folderId);
          }
          return;
        }
        if (st.phase === 'FAILED' || st.phase === 'ABORTED') {
          throw new Error(st.error || 'Telegram transfer failed');
        }
        this.updateItem(localId, {
          telegramPercent: st.telegramPercent,
          currentPart: st.currentPart,
          totalParts: st.totalParts,
        });
        await new Promise((r) => setTimeout(r, 700));
      }
    } catch (err) {
      if (this.pausedSet.has(localId) || ac.signal.aborted) {
        return;
      }
      this.updateItem(localId, {
        phase: 'FAILED',
        speedBytesPerSec: 0,
        error: err instanceof Error ? err.message : 'Upload failed',
      });
    } finally {
      this.controllers.delete(localId);
    }
  }
}

export const uploadManager = new UploadManager();
