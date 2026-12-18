'use client';

import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { formatBytes, formatSpeed } from '@/lib/format';
import { uploadManager } from '@/lib/uploader';
import { useDrive } from './DriveContext';

export function UploadDrawer() {
  const { uploadItems } = useDrive();
  const [collapsed, setCollapsed] = useState(false);

  if (uploadItems.length === 0) return null;

  const activeCount = uploadItems.filter(
    (i) => i.phase === 'QUEUED' || i.phase === 'UPLOADING_CHUNKS' || i.phase === 'SYNCING_TELEGRAM',
  ).length;
  const completedCount = uploadItems.filter((i) => i.phase === 'COMPLETED').length;

  return (
    <div className="fixed bottom-5 right-5 z-40 w-[380px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <UploadCloud className="h-4 w-4 text-blue-600" />
          <span className="text-xs font-semibold">
            {activeCount > 0
              ? `Uploading ${activeCount} item${activeCount > 1 ? 's' : ''}`
              : `${completedCount} upload${completedCount !== 1 ? 's' : ''} complete`}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {completedCount > 0 && (
            <button
              type="button"
              onClick={() => uploadManager.clearFinished()}
              title="Clear finished"
              className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {collapsed ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="max-h-72 divide-y divide-[var(--border-subtle)] overflow-y-auto">
          {uploadItems.map((item) => {
            const overallPercent =
              item.phase === 'COMPLETED'
                ? 100
                : item.phase === 'SYNCING_TELEGRAM'
                  ? Math.round(50 + item.telegramPercent * 0.5)
                  : Math.round(item.chunkPercent * 0.5);

            return (
              <div key={item.id} className="space-y-1.5 px-4 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{item.file.name}</p>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {formatBytes(item.file.size)} ·{' '}
                      {item.phase === 'QUEUED' && 'Queued'}
                      {item.phase === 'UPLOADING_CHUNKS' &&
                        `Uploading ${item.chunkPercent}% (${formatSpeed(item.speedBytesPerSec)})`}
                      {item.phase === 'SYNCING_TELEGRAM' &&
                        `Syncing to Telegram ${item.telegramPercent}%${
                          item.totalParts > 1 ? ` · Part ${item.currentPart}/${item.totalParts}` : ''
                        }`}
                      {item.phase === 'PAUSED' && 'Paused'}
                      {item.phase === 'COMPLETED' && 'Stored in Telegram'}
                      {item.phase === 'CANCELLED' && 'Cancelled'}
                      {item.phase === 'FAILED' && (
                        <span className="text-red-600">{item.error || 'Failed'}</span>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-1">
                    {item.phase === 'UPLOADING_CHUNKS' && (
                      <button
                        type="button"
                        onClick={() => uploadManager.pause(item.id)}
                        title="Pause"
                        className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                      >
                        <Pause className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {item.phase === 'PAUSED' && (
                      <button
                        type="button"
                        onClick={() => uploadManager.resume(item.id)}
                        title="Resume"
                        className="rounded-md p-1 text-blue-600 hover:bg-[var(--bg-subtle)]"
                      >
                        <Play className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {item.phase === 'FAILED' && (
                      <button
                        type="button"
                        onClick={() => uploadManager.resume(item.id)}
                        title="Retry"
                        className="rounded-md p-1 text-blue-600 hover:bg-[var(--bg-subtle)]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {item.phase === 'COMPLETED' ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    ) : item.phase === 'FAILED' ? (
                      <AlertCircle className="h-4 w-4 text-red-600" />
                    ) : (
                      item.phase !== 'CANCELLED' && (
                        <button
                          type="button"
                          onClick={() => uploadManager.cancel(item.id)}
                          title="Cancel"
                          className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )
                    )}
                  </div>
                </div>

                {(item.phase === 'UPLOADING_CHUNKS' ||
                  item.phase === 'SYNCING_TELEGRAM' ||
                  item.phase === 'PAUSED') && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    <div
                      className={`h-full transition-all duration-300 ${
                        item.phase === 'SYNCING_TELEGRAM' ? 'bg-emerald-500' : 'bg-blue-600'
                      }`}
                      style={{ width: `${overallPercent}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
