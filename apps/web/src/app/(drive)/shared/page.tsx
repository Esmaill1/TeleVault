'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ShareLinkDto } from '@televault/shared';
import { Check, Copy, ExternalLink, Link2, Loader2, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { formatBytes, formatDateShort } from '@/lib/format';
import { FileIcon } from '@/components/ui/FileIcon';

export default function SharedLinksPage() {
  const [shares, setShares] = useState<ShareLinkDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listShares();
      setShares(res.shares);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copy = async (share: ShareLinkDto) => {
    await navigator.clipboard.writeText(`${window.location.origin}/s/${share.token}`);
    setCopiedId(share.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const revoke = async (id: string) => {
    await api.revokeShare(id);
    setShares((prev) => prev.filter((s) => s.id !== id));
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-bold tracking-tight">Shared Links</h1>
        <p className="text-xs text-[var(--text-secondary)]">
          Manage active public links, download limits, and password protection.
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
        </div>
      ) : shares.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] py-16 text-center">
          <Link2 className="mx-auto h-8 w-8 text-[var(--text-muted)]" />
          <p className="mt-3 text-sm font-semibold">No active share links</p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Open any file&apos;s menu and choose Share Link to create one.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-3">File</th>
                <th className="hidden px-3 py-3 sm:table-cell">Protection</th>
                <th className="hidden px-3 py-3 md:table-cell">Downloads</th>
                <th className="hidden px-3 py-3 lg:table-cell">Created</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {shares.map((s) => (
                <tr key={s.id} className="hover:bg-[var(--bg-subtle)]/50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <FileIcon category={s.fileCategory} className="h-4 w-4 shrink-0" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{s.fileName}</p>
                        <p className="font-mono text-[11px] text-[var(--text-muted)]">
                          {formatBytes(s.fileSizeBytes)} · /s/{s.token.slice(0, 10)}...
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="hidden px-3 py-3 text-[var(--text-secondary)] sm:table-cell">
                    {s.hasPassword ? 'Password' : 'Public'}
                    {s.expiresAt ? ` · Exp ${formatDateShort(s.expiresAt)}` : ''}
                  </td>
                  <td className="hidden px-3 py-3 font-mono md:table-cell">
                    {s.downloadCount}
                    {s.maxDownloads ? ` / ${s.maxDownloads}` : ''}
                  </td>
                  <td className="hidden px-3 py-3 text-[var(--text-secondary)] lg:table-cell">
                    {formatDateShort(s.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <a
                        href={`/s/${s.token}`}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                        title="Open share page"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => void copy(s)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1 font-medium hover:bg-[var(--bg-hover)]"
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
                        className="rounded-lg p-1.5 text-red-600 hover:bg-red-500/10"
                        title="Revoke link"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
