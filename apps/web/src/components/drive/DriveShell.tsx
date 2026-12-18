'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { FileCategory } from '@televault/shared';
import {
  ArrowDownUp,
  Bot,
  Clock,
  CloudDownload,
  FolderPlus,
  HardDrive,
  LayoutGrid,
  Link2,
  List,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Star,
  Sun,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { CATEGORY_META, formatBytes } from '@/lib/format';
import { PreviewModal } from '@/components/preview/PreviewModal';
import { useDrive } from './DriveContext';
import { ShareModal } from './ShareModal';
import { UploadDrawer } from './UploadDrawer';

const CATEGORY_LIST: FileCategory[] = [
  'IMAGE',
  'VIDEO',
  'AUDIO',
  'DOCUMENT',
  'ARCHIVE',
  'CODE',
  'OTHER',
];

const TAG_COLORS = ['#2563eb', '#ec4899', '#8b5cf6', '#10b981', '#f59e0b', '#06b6d4'];

export function DriveShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    user,
    loadingUser,
    stats,
    tags,
    theme,
    toggleTheme,
    viewMode,
    setViewMode,
    sortField,
    setSortField,
    sortOrder,
    setSortOrder,
    activeFolderId,
    searchFilters,
    setSearchFilters,
    hasActiveSearch,
    clearSearch,
    triggerFilePicker,
    newFolderOpen,
    setNewFolderOpen,
    refreshTags,
    bumpRefresh,
  } = useDrive();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [tagCreateOpen, setTagCreateOpen] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_COLORS[0]);
  const [folderName, setFolderName] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    router.replace('/login');
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderName.trim()) return;
    setFolderBusy(true);
    try {
      await api.createFolder(folderName.trim(), pathname === '/drive' ? activeFolderId : null);
      setFolderName('');
      setNewFolderOpen(false);
      bumpRefresh();
    } finally {
      setFolderBusy(false);
    }
  };

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim()) return;
    await api.createTag(newTagName.trim(), newTagColor);
    setNewTagName('');
    setTagCreateOpen(false);
    await refreshTags();
  };

  const toggleSearchTag = (tagId: string) => {
    setSearchFilters((prev) => {
      const exists = prev.tagIds.includes(tagId);
      return {
        ...prev,
        tagIds: exists ? prev.tagIds.filter((t) => t !== tagId) : [...prev.tagIds, tagId],
      };
    });
    if (pathname !== '/drive') router.push('/drive');
  };

  const navItems = [
    { href: '/drive', label: 'My Drive', icon: HardDrive },
    { href: '/recent', label: 'Recent', icon: Clock },
    { href: '/starred', label: 'Starred', icon: Star },
    { href: '/shared', label: 'Shared Links', icon: Link2 },
    { href: '/import', label: 'Google Drive', icon: CloudDownload },
    { href: '/trash', label: 'Trash', icon: Trash2 },
  ];

  const totalBytesNum = Number(stats?.totalBytes ?? '0');

  if (loadingUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)]">
        <div className="flex items-center gap-3 text-sm text-[var(--text-secondary)]">
          <HardDrive className="h-5 w-5 animate-pulse text-blue-600" />
          Loading workspace...
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-transform lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-5 py-4">
          <Link
            href="/drive"
            onClick={() => clearSearch()}
            className="flex items-center gap-2.5"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
              <HardDrive className="h-4 w-4" />
            </div>
            <span className="text-base font-bold tracking-tight">TeleVault</span>
          </Link>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-lg p-1 text-[var(--text-secondary)] lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Primary Actions */}
        <div className="space-y-2 px-4 pb-3">
          <button
            type="button"
            onClick={() => triggerFilePicker(pathname === '/drive' ? activeFolderId : null)}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-700"
          >
            <Upload className="h-4 w-4" />
            Upload Files
          </button>
          <button
            type="button"
            onClick={() => setNewFolderOpen(true)}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            New Folder
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-2">
          <div className="space-y-0.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href && !hasActiveSearch;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => {
                    clearSearch();
                    setMobileMenuOpen(false);
                  }}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </div>

          {/* Tags */}
          <div>
            <div className="mb-1.5 flex items-center justify-between px-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Tags
              </span>
              <button
                type="button"
                onClick={() => setTagCreateOpen((v) => !v)}
                title="Create tag"
                className="rounded-md p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {tagCreateOpen && (
              <form onSubmit={handleCreateTag} className="mb-2 space-y-2 rounded-xl bg-[var(--bg-subtle)] p-2.5">
                <input
                  type="text"
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  placeholder="Tag name"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs outline-none focus:border-blue-600"
                />
                <div className="flex items-center justify-between">
                  <div className="flex gap-1">
                    {TAG_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNewTagColor(c)}
                        className={`h-4 w-4 rounded-full ${
                          newTagColor === c ? 'ring-2 ring-offset-1 ring-blue-600' : ''
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                  <button
                    type="submit"
                    className="rounded-md bg-blue-600 px-2 py-0.5 text-[11px] font-semibold text-white"
                  >
                    Add
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-0.5">
              {tags.length === 0 ? (
                <p className="px-3 py-1 text-xs text-[var(--text-muted)]">No tags yet</p>
              ) : (
                tags.map((t) => {
                  const selected = searchFilters.tagIds.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggleSearchTag(t.id)}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-left text-xs font-medium transition ${
                        selected
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: t.color }}
                        />
                        <span className="truncate">{t.name}</span>
                      </span>
                      <Tag className="h-3 w-3 opacity-40" />
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </nav>

        {/* Bottom Storage Widget & Settings */}
        <div className="space-y-2 border-t border-[var(--border-subtle)] p-4">
          <div className="rounded-xl bg-[var(--bg-subtle)] p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Telegram Vault</span>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                Unlimited
              </span>
            </div>
            <p className="mt-1 text-[var(--text-secondary)]">
              {formatBytes(stats?.totalBytes ?? '0')} used · {stats?.totalFiles ?? 0} files
            </p>
            {totalBytesNum > 0 && stats && (
              <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-hover)]">
                {stats.categories.map((cat) => {
                  const pct = Math.max(4, (Number(cat.sizeBytes) / totalBytesNum) * 100);
                  return (
                    <div
                      key={cat.category}
                      title={`${CATEGORY_META[cat.category].label}: ${formatBytes(cat.sizeBytes)}`}
                      className={CATEGORY_META[cat.category].barColor}
                      style={{ width: `${pct}%` }}
                    />
                  );
                })}
              </div>
            )}
            <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <Bot className="h-3.5 w-3.5" />
              <span>
                {stats?.activeBotWorkers
                  ? `${stats.activeBotWorkers} bot worker${stats.activeBotWorkers > 1 ? 's' : ''} active`
                  : 'User MTProto session'}
              </span>
            </div>
          </div>

          <Link
            href="/settings"
            onClick={() => setMobileMenuOpen(false)}
            className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${
              pathname === '/settings'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Settings className="h-4 w-4" />
            Channels &amp; Bots
          </Link>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="relative z-20 flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 sm:px-6">
          <div className="flex flex-1 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* Instant Search Bar */}
            <div className="relative flex-1 max-w-xl">
              <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchFilters.q}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchFilters((prev) => ({ ...prev, q: val }));
                  if (val && pathname !== '/drive') {
                    router.push('/drive');
                  }
                }}
                placeholder="Search files, folders... (Ctrl+K)"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-2 pl-10 pr-20 text-sm outline-none transition focus:border-blue-600 focus:bg-[var(--bg-surface)]"
              />
              <div className="absolute right-2 top-1.5 flex items-center gap-1">
                {hasActiveSearch && (
                  <button
                    type="button"
                    onClick={clearSearch}
                    title="Clear search & filters"
                    className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFilterOpen((v) => !v)}
                  title="Search filters"
                  className={`rounded-lg p-1.5 transition ${
                    filterOpen ||
                    searchFilters.category ||
                    searchFilters.tagIds.length > 0 ||
                    searchFilters.starredOnly ||
                    searchFilters.minSize
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Filter Popover */}
              {filterOpen && (
                <div className="absolute left-0 right-0 top-12 z-30 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-xl">
                  <div className="space-y-4">
                    <div>
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        File Type
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {CATEGORY_LIST.map((cat) => {
                          const active = searchFilters.category === cat;
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => {
                                setSearchFilters((prev) => ({
                                  ...prev,
                                  category: active ? undefined : cat,
                                }));
                                if (pathname !== '/drive') router.push('/drive');
                              }}
                              className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                                active
                                  ? 'bg-blue-600 text-white'
                                  : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                              }`}
                            >
                              {CATEGORY_META[cat].label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          Min Size
                        </p>
                        <select
                          value={searchFilters.minSize ?? ''}
                          onChange={(e) => {
                            setSearchFilters((prev) => ({
                              ...prev,
                              minSize: e.target.value || undefined,
                            }));
                            if (pathname !== '/drive') router.push('/drive');
                          }}
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs outline-none"
                        >
                          <option value="">Any size</option>
                          <option value={String(10 * 1024 * 1024)}>&gt; 10 MB</option>
                          <option value={String(100 * 1024 * 1024)}>&gt; 100 MB</option>
                          <option value={String(1024 * 1024 * 1024)}>&gt; 1 GB</option>
                        </select>
                      </div>
                      <div className="flex items-end">
                        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium">
                          <input
                            type="checkbox"
                            checked={searchFilters.starredOnly}
                            onChange={(e) => {
                              setSearchFilters((prev) => ({
                                ...prev,
                                starredOnly: e.target.checked,
                              }));
                              if (pathname !== '/drive') router.push('/drive');
                            }}
                          />
                          Starred only
                        </label>
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-3">
                      <button
                        type="button"
                        onClick={() => {
                          clearSearch();
                          setFilterOpen(false);
                        }}
                        className="text-xs font-medium text-[var(--text-secondary)] hover:underline"
                      >
                        Reset filters
                      </button>
                      <button
                        type="button"
                        onClick={() => setFilterOpen(false)}
                        className="rounded-lg bg-blue-600 px-3 py-1 text-xs font-semibold text-white"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-2">
            {/* Sort */}
            <div className="hidden items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 sm:flex">
              <ArrowDownUp className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <select
                value={`${sortField}:${sortOrder}`}
                onChange={(e) => {
                  const [f, o] = e.target.value.split(':') as [
                    'name' | 'sizeBytes' | 'createdAt' | 'updatedAt',
                    'asc' | 'desc',
                  ];
                  setSortField(f);
                  setSortOrder(o);
                }}
                className="bg-transparent text-xs font-medium outline-none"
              >
                <option value="createdAt:desc">Newest first</option>
                <option value="createdAt:asc">Oldest first</option>
                <option value="name:asc">Name A–Z</option>
                <option value="name:desc">Name Z–A</option>
                <option value="sizeBytes:desc">Largest first</option>
              </select>
            </div>

            {/* Grid / List toggle */}
            <div className="flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                title="Grid view"
                className={`rounded-lg p-1.5 ${
                  viewMode === 'grid'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                title="List view"
                className={`rounded-lg p-1.5 ${
                  viewMode === 'list'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              title="Toggle theme"
              className="rounded-xl border border-[var(--border-subtle)] p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <div className="hidden items-center gap-2 rounded-xl border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs md:flex">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span className="max-w-[110px] truncate font-medium">
                {user?.firstName || user?.username || 'Telegram User'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Sign out"
              className="rounded-xl border border-[var(--border-subtle)] p-2 text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-600"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Page Content */}
        <main className="relative flex-1 overflow-y-auto p-4 sm:p-6">{children}</main>
      </div>

      {/* Global Overlays */}
      <UploadDrawer />
      <PreviewModal />
      <ShareModal />

      {/* New Folder Modal */}
      {newFolderOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleCreateFolder}
            className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-xl"
          >
            <h3 className="text-base font-semibold">Create New Folder</h3>
            <input
              type="text"
              required
              autoFocus
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              placeholder="Folder name"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-600"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setNewFolderOpen(false);
                  setFolderName('');
                }}
                className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={folderBusy}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
