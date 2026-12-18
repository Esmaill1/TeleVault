'use client';

import { useEffect, useState } from 'react';
import type { ShareLinkDto } from '@televault/shared';
import { Check, Copy, Link2, Loader2, Trash2, X } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDateShort } from '@/lib/format';
import { useDrive } from './DriveContext';

export function ShareModal() {
  const { shareTarget, closeShare } = useDrive();
  const [links, setLinks] = useState<ShareLinkDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [password, setPassword] = useState('');
  const [expiryHours, setExpiryHours] = useState<string>('0');
  const [maxDownloads, setMaxDownloads] = useState('');
  const [creating, setCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!shareTarget) return;
    setLoading(true);
    setPassword('');
    setExpiryHours('0');
    setMaxDownloads('');
    setError(null);
    api
      .listShares()
      .then((res) => {
        setLinks(res.shares.filter((s) => s.fileId === shareTarget.id));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [shareTarget]);

  if (!shareTarget) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const hoursNum = Number(expiryHours);
      const expiresAt =
        hoursNum > 0
          ? new Date(Date.now() + hoursNum * 3600 * 1000).toISOString()
          : undefined;
      const maxDl = maxDownloads.trim() ? Number(maxDownloads) : undefined;

      const res = await api.createShare({
        fileId: shareTarget.id,
        password: password.trim() || undefined,
        expiresAt,
        maxDownloads: maxDl,
      });
      setLinks((prev) => [res.share, ...prev]);
      setPassword('');
      setMaxDownloads('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create share link');
    } finally {
      setCreating(false);
    }
  };

  const copyLink = async (share: ShareLinkDto) => {
    const url = `${window.location.origin}/s/${share.token}`;
    await navigator.clipboard.writeText(url);
    setCopiedId(share.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const revoke = async (id: string) => {
    await api.revokeShare(id);
    setLinks((prev) => prev.filter((l) => l.id !== id));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">Share file</h2>
            <p className="truncate text-xs text-[var(--text-secondary)]">{shareTarget.name}</p>
          </div>
          <button
            type="button"
            onClick={closeShare}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleCreate} className="mt-5 space-y-3 rounded-xl bg-[var(--bg-subtle)] p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Password (optional)
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="No password"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Expires in
              </label>
              <select
                value={expiryHours}
                onChange={(e) => setExpiryHours(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs outline-none focus:border-blue-600"
              >
                <option value="0">Never</option>
                <option value="1">1 hour</option>
                <option value="24">24 hours</option>
                <option value="168">7 days</option>
                <option value="720">30 days</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Max downloads
              </label>
              <input
                type="number"
                min={1}
                value={maxDownloads}
                onChange={(e) => setMaxDownloads(e.target.value)}
                placeholder="Unlimited"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs outline-none focus:border-blue-600"
              />
            </div>
          </div>

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={creating}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
            Create Share Link
          </button>
        </form>

        <div className="mt-5">
          <p className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">
            Active Share Links ({links.length})
          </p>
          {loading ? (
            <div className="py-4 text-center">
              <Loader2 className="mx-auto h-4 w-4 animate-spin text-blue-600" />
            </div>
          ) : links.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--border-subtle)] py-5 text-center text-xs text-[var(--text-muted)]">
              No active links for this file yet.
            </p>
          ) : (
            <div className="max-h-52 space-y-2 overflow-y-auto">
              {links.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs">/s/{s.token}</p>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {s.downloadCount}
                      {s.maxDownloads ? `/${s.maxDownloads}` : ''} downloads
                      {s.hasPassword ? ' · Password' : ''}
                      {s.expiresAt ? ` · Expires ${formatDateShort(s.expiresAt)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void copyLink(s)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-hover)]"
                    >
                      {copiedId === s.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === s.id ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void revoke(s.id)}
                      title="Revoke link"
                      className="rounded-lg p-1.5 text-red-600 hover:bg-red-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
