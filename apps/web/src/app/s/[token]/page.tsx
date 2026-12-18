'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import type { PublicShareInfoDto } from '@televault/shared';
import { Download, HardDrive, KeyRound, Loader2, Lock } from 'lucide-react';
import {
  api,
  getPublicShareDownloadUrl,
  getPublicShareStreamUrl,
} from '@/lib/api';
import { formatBytes } from '@/lib/format';
import { FileIcon } from '@/components/ui/FileIcon';

export default function PublicSharePage() {
  const params = useParams<{ token: string }>();
  const token = params.token;

  const [info, setInfo] = useState<PublicShareInfoDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);

  const loadShare = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getPublicShare(token);
      setInfo(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Share link not found');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadShare();
  }, [loadShare]);

  useEffect(() => {
    if (!info || !info.unlocked || info.previewType !== 'text') return;
    fetch(getPublicShareStreamUrl(token), {
      headers: { Range: 'bytes=0-262143' },
      credentials: 'include',
    })
      .then((r) => (r.ok ? r.text() : Promise.reject()))
      .then(setTextPreview)
      .catch(() => setTextPreview(null));
  }, [info, token]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlocking(true);
    setUnlockError(null);
    try {
      await api.unlockPublicShare(token, password);
      await loadShare();
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Incorrect password');
    } finally {
      setUnlocking(false);
    }
  };

  const streamUrl = getPublicShareStreamUrl(token);
  const downloadUrl = getPublicShareDownloadUrl(token);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
            <HardDrive className="h-4 w-4" />
          </div>
          <span className="font-bold tracking-tight">TeleVault</span>
          <span className="text-xs text-[var(--text-muted)]">Shared File</span>
        </div>
        {info?.unlocked && (
          <a
            href={downloadUrl}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <Download className="h-4 w-4" />
            Download ({formatBytes(info.sizeBytes)})
          </a>
        )}
      </header>

      <main className="flex flex-1 items-center justify-center p-6">
        {loading ? (
          <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
        ) : error || !info ? (
          <div className="max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center">
            <p className="text-base font-semibold">Link unavailable</p>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {error || 'This shared link may have expired or been revoked.'}
            </p>
          </div>
        ) : info.revoked || info.expired || info.limitReached ? (
          <div className="max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center">
            <p className="text-base font-semibold">
              {info.revoked
                ? 'This link was revoked'
                : info.expired
                  ? 'This link has expired'
                  : 'Download limit reached'}
            </p>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Contact the file owner for a new share link.
            </p>
          </div>
        ) : info.requiresPassword && !info.unlocked ? (
          <form
            onSubmit={handleUnlock}
            className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 shadow-sm"
          >
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-amber-500/10 p-2.5 text-amber-600">
                <Lock className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{info.fileName}</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {formatBytes(info.sizeBytes)} · Password protected
                </p>
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                Enter share password
              </label>
              <div className="relative">
                <KeyRound className="absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
                <input
                  type="password"
                  required
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-600"
                />
              </div>
            </div>
            {unlockError && <p className="text-xs font-medium text-red-600">{unlockError}</p>}
            <button
              type="submit"
              disabled={unlocking}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {unlocking && <Loader2 className="h-4 w-4 animate-spin" />}
              Unlock File
            </button>
          </form>
        ) : (
          <div className="w-full max-w-4xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
              <div className="flex items-center gap-3.5 min-w-0">
                <FileIcon category={info.category} withContainer />
                <div className="min-w-0">
                  <h1 className="truncate text-base font-semibold">{info.fileName}</h1>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {formatBytes(info.sizeBytes)} · {info.mimeType}
                  </p>
                </div>
              </div>
              <a
                href={downloadUrl}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              >
                <Download className="h-4 w-4" />
                Download
              </a>
            </div>

            <div className="flex min-h-[420px] items-center justify-center overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
              {info.previewType === 'image' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={streamUrl}
                  alt={info.fileName}
                  className="max-h-[70vh] w-auto rounded-lg object-contain"
                />
              ) : info.previewType === 'video' ? (
                <video
                  src={streamUrl}
                  controls
                  className="max-h-[70vh] w-full rounded-xl bg-black"
                />
              ) : info.previewType === 'audio' ? (
                <audio src={streamUrl} controls className="w-full max-w-md" />
              ) : info.previewType === 'pdf' ? (
                <iframe
                  src={streamUrl}
                  title={info.fileName}
                  className="h-[72vh] w-full rounded-lg border-0"
                />
              ) : info.previewType === 'text' && textPreview !== null ? (
                <pre className="max-h-[70vh] w-full overflow-auto rounded-xl bg-[var(--bg-canvas)] p-4 font-mono text-xs leading-relaxed">
                  {textPreview}
                </pre>
              ) : (
                <div className="space-y-3 py-12 text-center">
                  <FileIcon category={info.category} className="mx-auto h-10 w-10" withContainer />
                  <p className="text-sm text-[var(--text-secondary)]">
                    Inline preview isn&apos;t available for this file type.
                  </p>
                  <a
                    href={downloadUrl}
                    className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                  >
                    <Download className="h-4 w-4" />
                    Download File
                  </a>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
