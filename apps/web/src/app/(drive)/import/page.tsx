'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  BreadcrumbItem,
  FolderDto,
  GoogleDriveItemDto,
  GoogleStatusDto,
  TransferJobDto,
} from '@televault/shared';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CloudDownload,
  File as FileIconOutline,
  Folder as FolderIcon,
  Home,
  Loader2,
  RefreshCw,
  Search,
  Square,
  Unlink,
  XCircle,
  Zap,
} from 'lucide-react';
import { api } from '@/lib/api';
import { formatBytes, formatDateShort } from '@/lib/format';
import { useDrive } from '@/components/drive/DriveContext';

export default function GoogleDriveImportPage() {
  const { refreshStats, bumpRefresh } = useDrive();

  const [status, setStatus] = useState<GoogleStatusDto | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Google Drive browser state
  const [gFolderId, setGFolderId] = useState<string>('root');
  const [gBreadcrumbs, setGBreadcrumbs] = useState<BreadcrumbItem[]>([]);
  const [gSearch, setGSearch] = useState('');
  const [gItems, setGItems] = useState<GoogleDriveItemDto[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // TeleVault destination folder
  const [tvFolders, setTvFolders] = useState<FolderDto[]>([]);
  const [targetFolderId, setTargetFolderId] = useState<string>('');

  // Transfer jobs + Colab Turbo Worker
  const [jobs, setJobs] = useState<TransferJobDto[]>([]);
  const [expandedJobIds, setExpandedJobIds] = useState<Set<string>>(new Set());
  const [startingTransfer, setStartingTransfer] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [workerLinkInput, setWorkerLinkInput] = useState('');
  const [connectingWorker, setConnectingWorker] = useState(false);
  const [useColabWorker, setUseColabWorker] = useState(true);
  const [showColabHelp, setShowColabHelp] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const s = await api.getGoogleStatus();
      setStatus({
        ...s,
        colabWorker: s.colabWorker ?? { configured: false, url: null, online: false },
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to check Google Drive status',
      });
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  const loadGoogleFiles = useCallback(
    async (opts?: { folderId?: string; q?: string; appendToken?: string }) => {
      setLoadingFiles(true);
      try {
        const res = await api.listGoogleFiles({
          folderId: opts?.folderId ?? gFolderId,
          q: opts?.q !== undefined ? opts.q : gSearch || undefined,
          pageToken: opts?.appendToken,
        });
        if (opts?.appendToken) {
          setGItems((prev) => [...prev, ...res.items]);
        } else {
          setGItems(res.items);
          setSelectedIds(new Set());
        }
        setGBreadcrumbs(res.breadcrumbs);
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        setNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'Could not load Google Drive files',
        });
      } finally {
        setLoadingFiles(false);
      }
    },
    [gFolderId, gSearch],
  );

  const loadTransfers = useCallback(async () => {
    try {
      const res = await api.listGoogleTransfers();
      setJobs((prev) => {
        const hadRunning = prev.some((j) => j.status === 'QUEUED' || j.status === 'RUNNING');
        const hasRunning = res.jobs.some((j) => j.status === 'QUEUED' || j.status === 'RUNNING');
        if (hadRunning && !hasRunning) {
          void refreshStats();
          bumpRefresh();
        }
        return res.jobs;
      });
    } catch {
      // ignore transient polling failure
    }
  }, [refreshStats, bumpRefresh]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('google') === 'connected') {
        setNotice({ type: 'success', text: 'Google Drive connected successfully!' });
        window.history.replaceState({}, '', '/import');
      } else if (sp.get('google_error')) {
        setNotice({
          type: 'error',
          text: `Google connection failed: ${sp.get('google_error')}`,
        });
        window.history.replaceState({}, '', '/import');
      }
    }
    void loadStatus();
    void loadTransfers();
    api
      .browseDrive({ folderId: null, view: 'drive', sort: 'name', order: 'asc' })
      .then((res) => setTvFolders(res.folders))
      .catch(() => {});
  }, [loadStatus, loadTransfers]);

  useEffect(() => {
    if (status?.connected) {
      void loadGoogleFiles({ folderId: gFolderId, q: gSearch || undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.connected, gFolderId]);

  // Poll active transfers every 1.5s
  useEffect(() => {
    const hasActive = jobs.some((j) => j.status === 'QUEUED' || j.status === 'RUNNING');
    if (!hasActive) return;
    const timer = setInterval(() => {
      void loadTransfers();
    }, 1500);
    return () => clearInterval(timer);
  }, [jobs, loadTransfers]);

  const handleConnectGoogle = async () => {
    setConnecting(true);
    setNotice(null);
    try {
      const returnTo = `${window.location.origin}/import`;
      const res = await api.getGoogleAuthUrl(returnTo);
      window.location.href = res.url;
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to start Google OAuth',
      });
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    if (!window.confirm('Disconnect your Google Drive account from TeleVault?')) return;
    await api.disconnectGoogle();
    setGItems([]);
    setSelectedIds(new Set());
    await loadStatus();
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === gItems.length && gItems.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(gItems.map((i) => i.id)));
    }
  };

  const handleStartTransfer = async () => {
    const selectedItems = gItems
      .filter((i) => selectedIds.has(i.id))
      .map((i) => ({
        id: i.id,
        name: i.name,
        mimeType: i.mimeType,
        sizeBytes: i.sizeBytes ?? undefined,
      }));

    if (selectedItems.length === 0) return;
    setStartingTransfer(true);
    setNotice(null);
    try {
      const res = await api.startGoogleTransfer({
        items: selectedItems,
        targetFolderId: targetFolderId || null,
        useColabWorker: status?.colabWorker?.online ? useColabWorker : false,
      });
      setJobs((prev) => [res.job, ...prev]);
      setSelectedIds(new Set());
      setNotice({
        type: 'success',
        text: `Started transferring ${res.job.totalFiles} file(s) directly to your Telegram storage channel.`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to queue transfer',
      });
    } finally {
      setStartingTransfer(false);
    }
  };

  const handleConnectWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workerLinkInput.trim()) return;
    setConnectingWorker(true);
    setNotice(null);
    try {
      const res = await api.connectColabWorker(workerLinkInput.trim());
      setStatus((prev) => (prev ? { ...prev, colabWorker: res.colabWorker } : prev));
      setWorkerLinkInput('');
      setUseColabWorker(true);
      setNotice({
        type: 'success',
        text: 'Colab Turbo Worker connected! Transfers will stream at Google datacenter speed with 0 Render bandwidth.',
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not connect Colab worker',
      });
    } finally {
      setConnectingWorker(false);
    }
  };

  const handleDisconnectWorker = async () => {
    await api.disconnectColabWorker();
    setStatus((prev) =>
      prev ? { ...prev, colabWorker: { configured: false, url: null, online: false } } : prev,
    );
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void loadGoogleFiles({ folderId: gFolderId, q: gSearch });
  };

  const colabWorker = status?.colabWorker ?? { configured: false, url: null, online: false };

  if (loadingStatus) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Google Drive → Telegram Transfer</h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Stream files and entire folder trees straight from Google Drive into your private
            Telegram channel without downloading them to your device.
          </p>
        </div>

        {status?.connected && (
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {status.email}
            </span>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-500/10"
            >
              <Unlink className="h-3.5 w-3.5" />
              Disconnect
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            notice.type === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-600'
          }`}
        >
          {notice.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {!status?.configured ? (
        <div className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
          <h2 className="text-base font-semibold">Google OAuth Setup Required</h2>
          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            To enable Google Drive imports, create an OAuth 2.0 Web Application client in{' '}
            <a
              href="https://console.cloud.google.com/apis/credentials"
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-blue-600 hover:underline"
            >
              Google Cloud Console
            </a>{' '}
            (enable the <strong>Google Drive API</strong>) and set these environment variables on
            your backend (<span className="font-mono">apps/api</span> / Render):
          </p>
          <div className="space-y-2 rounded-xl bg-[var(--bg-subtle)] p-4 font-mono text-xs">
            <p>GOOGLE_CLIENT_ID=&lt;your-client-id&gt;</p>
            <p>GOOGLE_CLIENT_SECRET=&lt;your-client-secret&gt;</p>
            <p>GOOGLE_REDIRECT_URI={status?.callbackUrl}</p>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            Add <span className="font-mono">{status?.callbackUrl}</span> as an Authorized redirect
            URI in Google Cloud Console, then restart/redeploy the API.
          </p>
        </div>
      ) : !status.connected ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-16 text-center">
          <div className="rounded-2xl bg-blue-600/10 p-4 text-blue-600">
            <CloudDownload className="h-8 w-8" />
          </div>
          <h2 className="mt-4 text-lg font-semibold">Connect your Google Drive</h2>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
            TeleVault requests read-only access (<span className="font-mono">drive.readonly</span>)
            so you can browse folders, export Google Docs/Sheets/Slides, and stream multi-GB files
            directly to Telegram.
          </p>
          <button
            type="button"
            onClick={() => void handleConnectGoogle()}
            disabled={connecting}
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
          >
            {connecting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CloudDownload className="h-4 w-4" />
            )}
            Connect Google Drive
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Colab Turbo Worker Panel */}
          <section className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="rounded-xl bg-amber-500/10 p-2 text-amber-600 dark:text-amber-400">
                  <Zap className="h-4 w-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold">Colab Turbo Worker (0 Render Bandwidth)</h2>
                    {colabWorker.online ? (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                        Online
                      </span>
                    ) : colabWorker.configured ? (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-600">
                        Offline
                      </span>
                    ) : (
                      <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                        Optional
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    Run <span className="font-mono">colab/televault_worker.ipynb</span> in Google
                    Colab and paste its tunnel link once—no Telegram or Google login inside Colab.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowColabHelp((v) => !v)}
                className="text-xs font-semibold text-blue-600 hover:underline"
              >
                {showColabHelp ? 'Hide steps' : 'How to get link'}
              </button>
            </div>

            {showColabHelp && (
              <ol className="list-inside list-decimal space-y-1 rounded-xl bg-[var(--bg-subtle)] p-3 text-xs text-[var(--text-secondary)]">
                <li>
                  Upload or open <span className="font-mono">colab/televault_worker.ipynb</span> in{' '}
                  <a
                    href="https://colab.research.google.com/"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-blue-600 hover:underline"
                  >
                    Google Colab
                  </a>
                  .
                </li>
                <li>Click the Play button on the single cell and wait ~20 seconds.</li>
                <li>
                  Copy the printed <span className="font-mono">https://....trycloudflare.com#secret=...</span>{' '}
                  link and paste it below. TeleVault passes scoped credentials directly when you start a transfer.
                </li>
              </ol>
            )}

            <form onSubmit={handleConnectWorker} className="flex flex-wrap gap-2">
              <input
                type="text"
                value={workerLinkInput}
                onChange={(e) => setWorkerLinkInput(e.target.value)}
                placeholder={
                  colabWorker.url
                    ? `Current: ${colabWorker.url} — paste a new link to update`
                    : 'Paste https://xxxx.trycloudflare.com#secret=...'
                }
                className="min-w-[240px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-xs outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={connectingWorker || !workerLinkInput.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {connectingWorker ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Zap className="h-3.5 w-3.5" />
                )}
                Connect Worker
              </button>
              {colabWorker.configured && (
                <button
                  type="button"
                  onClick={() => void handleDisconnectWorker()}
                  className="rounded-xl border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                >
                  Remove
                </button>
              )}
            </form>

            {colabWorker.online && (
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={useColabWorker}
                  onChange={(e) => setUseColabWorker(e.target.checked)}
                />
                Route transfers through Colab Turbo Worker (0 Render outbound bandwidth)
              </label>
            )}
          </section>

          {/* Connected: Browser + Transfer Controls */}
          <div className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <form onSubmit={handleSearchSubmit} className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                type="text"
                value={gSearch}
                onChange={(e) => setGSearch(e.target.value)}
                placeholder="Search Google Drive by name..."
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-1.5 pl-8 pr-16 text-xs outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                className="absolute right-1.5 top-1 rounded-lg bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-semibold hover:bg-[var(--bg-hover)]"
              >
                Search
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-[var(--text-secondary)]">Save to folder:</label>
              <select
                value={targetFolderId}
                onChange={(e) => setTargetFolderId(e.target.value)}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium outline-none focus:border-blue-600"
              >
                <option value="">My Drive (Root)</option>
                {tvFolders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={selectedIds.size === 0 || startingTransfer}
                onClick={() => void handleStartTransfer()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {startingTransfer ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowRight className="h-3.5 w-3.5" />
                )}
                Transfer Selected ({selectedIds.size})
              </button>
            </div>
          </div>

          {/* Breadcrumbs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setGSearch('');
                  setGFolderId('root');
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold hover:bg-[var(--bg-subtle)]"
              >
                <Home className="h-3.5 w-3.5" />
                Google Drive
              </button>
              {gBreadcrumbs.map((b) => (
                <div key={b.id} className="flex items-center gap-1">
                  <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <button
                    type="button"
                    onClick={() => {
                      setGSearch('');
                      setGFolderId(b.id);
                    }}
                    className="rounded-lg px-2 py-1 font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    {b.name}
                  </button>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void loadGoogleFiles()}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {/* File Table */}
          {loadingFiles && gItems.length === 0 ? (
            <div className="flex justify-center py-14">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
            </div>
          ) : gItems.length === 0 ? (
            <p className="py-12 text-center text-xs text-[var(--text-muted)]">
              No files found in this Google Drive view.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border-subtle)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <tr>
                    <th className="w-10 px-3 py-2.5">
                      <button type="button" onClick={toggleSelectAll}>
                        {selectedIds.size === gItems.length && gItems.length > 0 ? (
                          <CheckSquare className="h-4 w-4 text-blue-600" />
                        ) : (
                          <Square className="h-4 w-4" />
                        )}
                      </button>
                    </th>
                    <th className="px-3 py-2.5">Name</th>
                    <th className="hidden px-3 py-2.5 sm:table-cell">Type</th>
                    <th className="hidden px-3 py-2.5 md:table-cell">Size</th>
                    <th className="hidden px-3 py-2.5 lg:table-cell">Modified</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {gItems.map((item) => {
                    const checked = selectedIds.has(item.id);
                    return (
                      <tr key={item.id} className="hover:bg-[var(--bg-subtle)]/60">
                        <td className="px-3 py-2.5">
                          <button type="button" onClick={() => toggleSelect(item.id)}>
                            {checked ? (
                              <CheckSquare className="h-4 w-4 text-blue-600" />
                            ) : (
                              <Square className="h-4 w-4 text-[var(--text-muted)]" />
                            )}
                          </button>
                        </td>
                        <td className="px-3 py-2.5">
                          {item.isFolder ? (
                            <button
                              type="button"
                              onClick={() => {
                                setGSearch('');
                                setGFolderId(item.id);
                              }}
                              className="flex items-center gap-2.5 font-semibold hover:text-blue-600"
                            >
                              <FolderIcon className="h-4 w-4 shrink-0 fill-amber-400/20 text-amber-500" />
                              <span className="truncate">{item.name}</span>
                            </button>
                          ) : (
                            <div className="flex items-center gap-2.5 font-medium">
                              <FileIconOutline className="h-4 w-4 shrink-0 text-blue-600" />
                              <span className="max-w-sm truncate">{item.name}</span>
                            </div>
                          )}
                        </td>
                        <td className="hidden px-3 py-2.5 text-[var(--text-secondary)] sm:table-cell">
                          {item.isFolder
                            ? 'Folder (recursive)'
                            : item.exportLabel
                              ? item.exportLabel
                              : item.mimeType}
                        </td>
                        <td className="hidden px-3 py-2.5 font-mono text-[var(--text-secondary)] md:table-cell">
                          {item.sizeBytes ? formatBytes(item.sizeBytes) : item.isFolder ? '—' : 'Export'}
                        </td>
                        <td className="hidden px-3 py-2.5 text-[var(--text-secondary)] lg:table-cell">
                          {item.modifiedTime ? formatDateShort(item.modifiedTime) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {nextPageToken && (
                <div className="pt-4 text-center">
                  <button
                    type="button"
                    disabled={loadingFiles}
                    onClick={() => void loadGoogleFiles({ appendToken: nextPageToken })}
                    className="rounded-xl border border-[var(--border-subtle)] px-4 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    {loadingFiles ? 'Loading...' : 'Load More'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        </div>
      )}

      {/* Transfer Jobs Queue / History */}
      {jobs.length > 0 && (
        <section className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-sm font-semibold">Transfer Jobs ({jobs.length})</h2>
          <div className="space-y-2.5">
            {jobs.map((job) => {
              const totalBytes = Number(job.totalBytes);
              const doneBytes = Number(job.transferredBytes);
              const pct =
                job.status === 'COMPLETED'
                  ? 100
                  : totalBytes > 0
                    ? Math.min(99, Math.round((doneBytes / totalBytes) * 100))
                    : job.totalFiles > 0
                      ? Math.round((job.completedFiles / job.totalFiles) * 100)
                      : 0;
              const isExpanded = expandedJobIds.has(job.id);
              const isActive = job.status === 'QUEUED' || job.status === 'RUNNING';

              return (
                <div
                  key={job.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            job.status === 'COMPLETED'
                              ? 'bg-emerald-500/15 text-emerald-600'
                              : job.status === 'FAILED'
                                ? 'bg-red-500/15 text-red-600'
                                : job.status === 'CANCELLED'
                                  ? 'bg-zinc-500/15 text-zinc-500'
                                  : 'bg-blue-600/15 text-blue-600'
                          }`}
                        >
                          {job.status}
                        </span>
                        {job.workerMode === 'COLAB' && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-600">
                            <Zap className="h-2.5 w-2.5" />
                            Colab Turbo
                          </span>
                        )}
                        <span className="font-semibold">
                          {job.completedFiles}/{job.totalFiles} files
                          {job.failedFiles > 0 ? ` (${job.failedFiles} failed)` : ''}
                        </span>
                        <span className="text-[var(--text-muted)]">
                          {formatBytes(job.transferredBytes)} / {formatBytes(job.totalBytes)}
                        </span>
                      </div>
                      {job.currentFileName && (
                        <p className="mt-1 truncate text-[11px] text-[var(--text-secondary)]">
                          Streaming to Telegram: <strong>{job.currentFileName}</strong>
                        </p>
                      )}
                      {job.error && <p className="mt-1 text-[11px] text-red-600">{job.error}</p>}
                    </div>

                    <div className="flex items-center gap-2">
                      {isActive && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.cancelGoogleTransfer(job.id);
                            await loadTransfers();
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-2.5 py-1 text-[11px] font-medium text-red-600 hover:bg-red-500/10"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedJobIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(job.id)) next.delete(job.id);
                            else next.add(job.id);
                            return next;
                          })
                        }
                        className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isActive && (
                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                      <div
                        className="h-full bg-blue-600 transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}

                  {isExpanded && (
                    <div className="mt-3 max-h-56 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                      {job.items.map((it) => (
                        <div
                          key={it.id}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-[11px]"
                        >
                          <span className="truncate font-medium">{it.name}</span>
                          <span
                            className={`shrink-0 font-mono ${
                              it.status === 'COMPLETED'
                                ? 'text-emerald-600'
                                : it.status === 'FAILED'
                                  ? 'text-red-600'
                                  : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {it.status === 'TRANSFERRING'
                              ? `${it.progressPercent}%`
                              : it.error || it.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
