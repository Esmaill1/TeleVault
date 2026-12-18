'use client';

import { useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Info,
  Share2,
  Star,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api, getFileDownloadUrl, getFileStreamUrl } from '@/lib/api';
import { CATEGORY_META, formatBytes, formatDateShort } from '@/lib/format';
import { FileIcon } from '@/components/ui/FileIcon';
import { useDrive } from '@/components/drive/DriveContext';

export function PreviewModal() {
  const { previewState, openPreview, closePreview, openShare, bumpRefresh } = useDrive();
  const [showInfo, setShowInfo] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const file = previewState?.file ?? null;
  const list = previewState?.list ?? [];
  const currentIdx = file ? list.findIndex((f) => f.id === file.id) : -1;

  const goPrev = () => {
    if (currentIdx > 0) {
      setZoomed(false);
      openPreview(list[currentIdx - 1], list);
    }
  };
  const goNext = () => {
    if (currentIdx >= 0 && currentIdx < list.length - 1) {
      setZoomed(false);
      openPreview(list[currentIdx + 1], list);
    }
  };

  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePreview();
      if (e.key === 'ArrowLeft') goPrev();
      if (e.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, currentIdx, list]);

  useEffect(() => {
    if (!file || file.previewType !== 'text') {
      setTextContent(null);
      return;
    }
    let active = true;
    setTextLoading(true);
    fetch(getFileStreamUrl(file.id), {
      headers: { Range: 'bytes=0-524287' },
      credentials: 'include',
    })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('Failed to load'))))
      .then((txt) => {
        if (active) setTextContent(txt);
      })
      .catch(() => {
        if (active) setTextContent('Unable to preview text content.');
      })
      .finally(() => {
        if (active) setTextLoading(false);
      });
    return () => {
      active = false;
    };
  }, [file]);

  if (!file) return null;

  const streamUrl = getFileStreamUrl(file.id);
  const downloadUrl = getFileDownloadUrl(file.id);

  const toggleStar = async () => {
    const res = await api.updateFile(file.id, { isStarred: !file.isStarred });
    openPreview(
      res.file,
      list.map((f) => (f.id === res.file.id ? res.file : f)),
    );
    bumpRefresh();
  };

  const copyText = async () => {
    if (!textContent) return;
    await navigator.clipboard.writeText(textContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-zinc-950/92 text-white backdrop-blur-sm">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <FileIcon category={file.category} className="h-5 w-5" />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{file.name}</h2>
            <p className="text-xs text-zinc-400">
              {formatBytes(file.sizeBytes)} · {CATEGORY_META[file.category].label}
              {file.partCount > 1 ? ` · ${file.partCount} Telegram parts` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {file.previewType === 'image' && (
            <button
              type="button"
              onClick={() => setZoomed((z) => !z)}
              title={zoomed ? 'Fit to screen' : 'Zoom in'}
              className="rounded-lg p-2 text-zinc-300 hover:bg-white/10 hover:text-white"
            >
              {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => void toggleStar()}
            title={file.isStarred ? 'Unstar' : 'Star'}
            className="rounded-lg p-2 text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            <Star
              className={`h-4 w-4 ${file.isStarred ? 'fill-amber-400 text-amber-400' : ''}`}
            />
          </button>
          <button
            type="button"
            onClick={() => openShare(file)}
            title="Share link"
            className="rounded-lg p-2 text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            <Share2 className="h-4 w-4" />
          </button>
          <a
            href={downloadUrl}
            title="Download"
            className="rounded-lg p-2 text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            <Download className="h-4 w-4" />
          </a>
          <button
            type="button"
            onClick={() => setShowInfo((v) => !v)}
            title="File details"
            className={`rounded-lg p-2 hover:bg-white/10 ${
              showInfo ? 'bg-white/15 text-white' : 'text-zinc-300'
            }`}
          >
            <Info className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={closePreview}
            title="Close (Esc)"
            className="ml-1 rounded-lg p-2 text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Preview + Info Drawer */}
      <div className="relative flex flex-1 overflow-hidden">
        {currentIdx > 0 && (
          <button
            type="button"
            onClick={goPrev}
            className="absolute left-4 top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/50 p-2.5 text-white/80 backdrop-blur transition hover:bg-black/80 hover:text-white"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        <div className="flex flex-1 items-center justify-center overflow-auto p-6">
          {file.previewType === 'image' ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={streamUrl}
              alt={file.name}
              onClick={() => setZoomed((z) => !z)}
              className={`rounded-lg transition-transform duration-200 ${
                zoomed
                  ? 'max-h-none max-w-none cursor-zoom-out scale-125'
                  : 'max-h-[82vh] max-w-full cursor-zoom-in object-contain'
              }`}
            />
          ) : file.previewType === 'video' ? (
            <video
              key={file.id}
              src={streamUrl}
              controls
              autoPlay
              className="max-h-[82vh] w-full max-w-5xl rounded-xl bg-black shadow-2xl"
            />
          ) : file.previewType === 'audio' ? (
            <div className="w-full max-w-md space-y-5 rounded-2xl border border-white/10 bg-white/5 p-8 text-center">
              <FileIcon category="AUDIO" className="mx-auto h-12 w-12" />
              <p className="truncate text-sm font-medium">{file.name}</p>
              <audio key={file.id} src={streamUrl} controls autoPlay className="w-full" />
            </div>
          ) : file.previewType === 'pdf' ? (
            <iframe
              key={file.id}
              src={streamUrl}
              title={file.name}
              className="h-[82vh] w-full max-w-5xl rounded-xl bg-white"
            />
          ) : file.previewType === 'text' ? (
            <div className="flex h-[80vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-white/10 bg-zinc-900">
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-2 text-xs text-zinc-400">
                <span className="font-mono">{file.mimeType}</span>
                <button
                  type="button"
                  onClick={() => void copyText()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1 text-white hover:bg-white/20"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="flex-1 overflow-auto p-5 font-mono text-xs leading-relaxed text-zinc-100">
                {textLoading ? 'Streaming from Telegram...' : textContent}
              </pre>
            </div>
          ) : (
            <div className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-10 text-center">
              <FileIcon category={file.category} className="mx-auto h-12 w-12" />
              <div>
                <p className="text-base font-semibold">{file.name}</p>
                <p className="mt-1 text-xs text-zinc-400">
                  Preview is not supported for {file.mimeType}
                </p>
              </div>
              <a
                href={downloadUrl}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
              >
                <Download className="h-4 w-4" />
                Download ({formatBytes(file.sizeBytes)})
              </a>
            </div>
          )}
        </div>

        {currentIdx >= 0 && currentIdx < list.length - 1 && (
          <button
            type="button"
            onClick={goNext}
            className="absolute right-4 top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/50 p-2.5 text-white/80 backdrop-blur transition hover:bg-black/80 hover:text-white"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}

        {showInfo && (
          <aside className="w-80 shrink-0 overflow-y-auto border-l border-white/10 bg-zinc-900/95 p-5 text-xs">
            <h3 className="text-sm font-semibold">File Details</h3>
            <dl className="mt-4 space-y-3">
              <div>
                <dt className="text-zinc-400">Size</dt>
                <dd className="mt-0.5 font-medium">{formatBytes(file.sizeBytes)}</dd>
              </div>
              <div>
                <dt className="text-zinc-400">MIME Type</dt>
                <dd className="mt-0.5 font-mono">{file.mimeType}</dd>
              </div>
              <div>
                <dt className="text-zinc-400">Telegram Channel</dt>
                <dd className="mt-0.5 font-medium">{file.storageChannelTitle || 'Default Channel'}</dd>
              </div>
              <div>
                <dt className="text-zinc-400">Stored Parts</dt>
                <dd className="mt-0.5 font-medium">
                  {file.partCount} message{file.partCount !== 1 ? 's' : ''}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-400">Uploaded</dt>
                <dd className="mt-0.5 font-medium">{formatDateShort(file.createdAt)}</dd>
              </div>
              {file.sha256 && (
                <div>
                  <dt className="text-zinc-400">SHA-256</dt>
                  <dd className="mt-0.5 break-all font-mono text-[11px] text-zinc-300">
                    {file.sha256}
                  </dd>
                </div>
              )}
              {file.tags.length > 0 && (
                <div>
                  <dt className="text-zinc-400">Tags</dt>
                  <dd className="mt-1.5 flex flex-wrap gap-1.5">
                    {file.tags.map((t) => (
                      <span
                        key={t.id}
                        className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                        style={{ backgroundColor: `${t.color}22`, color: t.color }}
                      >
                        {t.name}
                      </span>
                    ))}
                  </dd>
                </div>
              )}
            </dl>
          </aside>
        )}
      </div>
    </div>
  );
}
