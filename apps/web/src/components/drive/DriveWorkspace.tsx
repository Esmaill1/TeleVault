'use client';

import { useCallback, useEffect, useState } from 'react';
import type { BreadcrumbItem, FileDto, FolderDto } from '@televault/shared';
import {
  CheckSquare,
  ChevronRight,
  Download,
  Eye,
  Folder as FolderIcon,
  FolderInput,
  Home,
  Loader2,
  MoreVertical,
  Pencil,
  RotateCcw,
  Share2,
  Square,
  Star,
  Tag as TagIcon,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { api, getFileDownloadUrl } from '@/lib/api';
import { CATEGORY_META, formatBytes, formatDateShort } from '@/lib/format';
import { FileIcon } from '@/components/ui/FileIcon';
import { useDrive } from './DriveContext';

interface DriveWorkspaceProps {
  view: 'drive' | 'recent' | 'starred' | 'trash';
  title: string;
}

export function DriveWorkspace({ view, title }: DriveWorkspaceProps) {
  const {
    viewMode,
    sortField,
    sortOrder,
    activeFolderId,
    setActiveFolderId,
    searchFilters,
    hasActiveSearch,
    clearSearch,
    enqueueUpload,
    triggerFilePicker,
    openPreview,
    openShare,
    tags,
    refreshStats,
    refreshNonce,
    bumpRefresh,
  } = useDrive();

  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([]);
  const [folders, setFolders] = useState<FolderDto[]>([]);
  const [files, setFiles] = useState<FileDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draggingOver, setDraggingOver] = useState(false);

  // Selection
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(new Set());

  // Context menu & Modals
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renameModal, setRenameModal] = useState<{
    type: 'file' | 'folder';
    id: string;
    name: string;
  } | null>(null);
  const [moveModal, setMoveModal] = useState<{
    fileIds: string[];
    folderIds: string[];
    title: string;
  } | null>(null);
  const [tagModalFile, setTagModalFile] = useState<FileDto | null>(null);
  const [moveDestList, setMoveDestList] = useState<FolderDto[]>([]);
  const [moveDestParent, setMoveDestParent] = useState<string | null>(null);
  const [moveTrail, setMoveTrail] = useState<BreadcrumbItem[]>([]);
  const [actionBusy, setActionBusy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (view === 'drive' && hasActiveSearch) {
        const res = await api.searchDrive({
          q: searchFilters.q || undefined,
          category: searchFilters.category,
          tagIds: searchFilters.tagIds,
          minSize: searchFilters.minSize,
          maxSize: searchFilters.maxSize,
          starredOnly: searchFilters.starredOnly || undefined,
        });
        setBreadcrumbs([]);
        setFolders(res.folders);
        setFiles(res.files);
      } else {
        const res = await api.browseDrive({
          folderId: view === 'drive' ? activeFolderId : null,
          view,
          sort: sortField,
          order: sortOrder,
        });
        setBreadcrumbs(res.breadcrumbs);
        setFolders(res.folders);
        setFiles(res.files);
      }
      setSelectedFileIds(new Set());
      setSelectedFolderIds(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load drive items');
    } finally {
      setLoading(false);
    }
  }, [view, hasActiveSearch, searchFilters, activeFolderId, sortField, sortOrder, refreshNonce]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Close menus on outside click
  useEffect(() => {
    if (!openMenuId) return;
    const handler = () => setOpenMenuId(null);
    window.addEventListener('click', handler);
    return () => window.removeEventListener('click', handler);
  }, [openMenuId]);

  const loadMoveFolders = useCallback(async (parentId: string | null) => {
    const res = await api.browseDrive({ folderId: parentId, view: 'drive', sort: 'name', order: 'asc' });
    setMoveDestList(res.folders);
    setMoveTrail(res.breadcrumbs);
    setMoveDestParent(parentId);
  }, []);

  const openMoveDialog = (fileIds: string[], folderIds: string[], label: string) => {
    setMoveModal({ fileIds, folderIds, title: label });
    void loadMoveFolders(null);
  };

  const handleConfirmMove = async () => {
    if (!moveModal) return;
    setActionBusy(true);
    try {
      await api.batchMove(moveModal.fileIds, moveModal.folderIds, moveDestParent);
      setMoveModal(null);
      bumpRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Move failed');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameModal || !renameModal.name.trim()) return;
    setActionBusy(true);
    try {
      if (renameModal.type === 'file') {
        await api.updateFile(renameModal.id, { name: renameModal.name.trim() });
      } else {
        await api.updateFolder(renameModal.id, { name: renameModal.name.trim() });
      }
      setRenameModal(null);
      bumpRefresh();
    } finally {
      setActionBusy(false);
    }
  };

  const toggleFileSelect = (id: string) => {
    setSelectedFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleFolderSelect = (id: string) => {
    setSelectedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const totalSelected = selectedFileIds.size + selectedFolderIds.size;

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDraggingOver(false);
    if (view !== 'drive') return;
    const dropped = Array.from(e.dataTransfer.files);
    if (dropped.length > 0) {
      enqueueUpload(dropped, activeFolderId);
    }
  };

  const handleEmptyTrash = async () => {
    if (!window.confirm('Permanently delete all items in Trash AND remove them from your Telegram channel?')) {
      return;
    }
    setActionBusy(true);
    try {
      await api.emptyTrash();
      bumpRefresh();
      await refreshStats();
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div
      className="relative min-h-full space-y-5"
      onDragOver={(e) => {
        if (view === 'drive') {
          e.preventDefault();
          setDraggingOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingOver(false);
      }}
      onDrop={handleDrop}
    >
      {/* Drag-and-drop Overlay */}
      {draggingOver && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-blue-600/10 backdrop-blur-[2px]">
          <div className="rounded-3xl border-2 border-dashed border-blue-600 bg-[var(--bg-surface)] px-10 py-8 text-center shadow-2xl">
            <UploadCloud className="mx-auto h-10 w-10 text-blue-600" />
            <p className="mt-3 text-base font-semibold">Drop files to upload to Telegram</p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Files over 1.95 GB are automatically split into seamless parts
            </p>
          </div>
        </div>
      )}

      {/* Header / Breadcrumbs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {view === 'drive' && !hasActiveSearch ? (
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <button
              type="button"
              onClick={() => setActiveFolderId(null)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-semibold transition hover:bg-[var(--bg-subtle)] ${
                activeFolderId === null ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              <Home className="h-4 w-4" />
              My Drive
            </button>
            {breadcrumbs.map((b, idx) => (
              <div key={b.id} className="flex items-center gap-1">
                <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
                <button
                  type="button"
                  onClick={() => setActiveFolderId(b.id)}
                  className={`rounded-lg px-2 py-1 font-semibold transition hover:bg-[var(--bg-subtle)] ${
                    idx === breadcrumbs.length - 1
                      ? 'text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {b.name}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-bold tracking-tight">
              {hasActiveSearch ? 'Search Results' : title}
            </h1>
            {hasActiveSearch && (
              <button
                type="button"
                onClick={clearSearch}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-3 w-3" />
                Clear filters
              </button>
            )}
          </div>
        )}

        <div className="flex items-center gap-2">
          {view === 'trash' && (folders.length > 0 || files.length > 0) && (
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => void handleEmptyTrash()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Empty Trash
            </button>
          )}
        </div>
      </div>

      {/* Batch Action Toolbar */}
      {totalSelected > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-600/25 bg-[var(--accent-soft)] px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[var(--accent)]">
            <span>{totalSelected} selected</span>
            <button
              type="button"
              onClick={() => {
                setSelectedFileIds(new Set());
                setSelectedFolderIds(new Set());
              }}
              className="underline opacity-80 hover:opacity-100"
            >
              Clear
            </button>
          </div>
          <div className="flex items-center gap-2">
            {view !== 'trash' ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    openMoveDialog(
                      [...selectedFileIds],
                      [...selectedFolderIds],
                      `${totalSelected} items`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--bg-surface)] px-3 py-1.5 font-medium shadow-xs hover:bg-[var(--bg-subtle)]"
                >
                  <FolderInput className="h-3.5 w-3.5" />
                  Move
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await api.batchTrash([...selectedFileIds], [...selectedFolderIds]);
                    bumpRefresh();
                    await refreshStats();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Move to Trash
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={async () => {
                    await Promise.all([
                      ...[...selectedFileIds].map((id) => api.restoreFile(id)),
                      ...[...selectedFolderIds].map((id) => api.restoreFolder(id)),
                    ]);
                    bumpRefresh();
                    await refreshStats();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--bg-surface)] px-3 py-1.5 font-medium shadow-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!window.confirm('Delete permanently from DB and Telegram channel?')) return;
                    await Promise.all([
                      ...[...selectedFileIds].map((id) => api.deleteFilePermanently(id)),
                      ...[...selectedFolderIds].map((id) => api.deleteFolderPermanently(id)),
                    ]);
                    bumpRefresh();
                    await refreshStats();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 font-medium text-white"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Permanently
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-600">
          {error}
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-40 animate-pulse rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
            />
          ))}
        </div>
      ) : folders.length === 0 && files.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-6 py-20 text-center">
          <div className="rounded-2xl bg-[var(--bg-subtle)] p-4 text-[var(--text-muted)]">
            <UploadCloud className="h-8 w-8" />
          </div>
          <h2 className="mt-4 text-base font-semibold">
            {hasActiveSearch
              ? 'No matching files or folders'
              : view === 'trash'
                ? 'Trash is empty'
                : view === 'starred'
                  ? 'No starred items yet'
                  : 'This folder is empty'}
          </h2>
          <p className="mt-1 max-w-sm text-xs text-[var(--text-secondary)]">
            {view === 'drive' && !hasActiveSearch
              ? 'Drag and drop files anywhere here, or click Upload Files to store them in your private Telegram channel.'
              : 'Items matching this view will appear here.'}
          </p>
          {view === 'drive' && !hasActiveSearch && (
            <button
              type="button"
              onClick={() => triggerFilePicker(activeFolderId)}
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Upload Files
            </button>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="space-y-6">
          {/* Folders Grid */}
          {folders.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Folders
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                {folders.map((folder) => {
                  const isSelected = selectedFolderIds.has(folder.id);
                  const menuKey = `folder:${folder.id}`;
                  return (
                    <div
                      key={folder.id}
                      onDoubleClick={() => {
                        if (view !== 'trash') {
                          clearSearch();
                          setActiveFolderId(folder.id);
                        }
                      }}
                      className={`group relative flex items-center justify-between gap-3 rounded-2xl border bg-[var(--bg-surface)] p-3.5 transition hover:shadow-sm ${
                        isSelected
                          ? 'border-blue-600 ring-2 ring-blue-600/20'
                          : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <button
                          type="button"
                          onClick={() => toggleFolderSelect(folder.id)}
                          className={`shrink-0 text-[var(--text-muted)] transition ${
                            isSelected ? 'text-blue-600' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          {isSelected ? (
                            <CheckSquare className="h-4 w-4" />
                          ) : (
                            <Square className="h-4 w-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (view !== 'trash') {
                              clearSearch();
                              setActiveFolderId(folder.id);
                            }
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <FolderIcon className="h-5 w-5 shrink-0 fill-blue-500/20 text-blue-600" />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">{folder.name}</p>
                            <p className="text-[11px] text-[var(--text-muted)]">
                              {(folder._count?.children ?? 0) + (folder._count?.files ?? 0)} items
                            </p>
                          </div>
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        {folder.isStarred && (
                          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenMenuId(openMenuId === menuKey ? null : menuKey);
                          }}
                          className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                        >
                          <MoreVertical className="h-4 w-4" />
                        </button>
                      </div>

                      {openMenuId === menuKey && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-2 top-11 z-30 w-44 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-xs shadow-lg"
                        >
                          {view !== 'trash' ? (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenMenuId(null);
                                  await api.updateFolder(folder.id, { isStarred: !folder.isStarred });
                                  bumpRefresh();
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
                              >
                                <Star className="h-3.5 w-3.5" />
                                {folder.isStarred ? 'Remove Star' : 'Add Star'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setRenameModal({ type: 'folder', id: folder.id, name: folder.name });
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Rename
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  openMoveDialog([], [folder.id], folder.name);
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
                              >
                                <FolderInput className="h-3.5 w-3.5" />
                                Move
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenMenuId(null);
                                  await api.trashFolder(folder.id);
                                  bumpRefresh();
                                  await refreshStats();
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-red-600 hover:bg-red-500/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Move to Trash
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenMenuId(null);
                                  await api.restoreFolder(folder.id);
                                  bumpRefresh();
                                  await refreshStats();
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Restore
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenMenuId(null);
                                  if (!window.confirm('Delete folder & all nested Telegram files permanently?')) return;
                                  await api.deleteFolderPermanently(folder.id);
                                  bumpRefresh();
                                  await refreshStats();
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-red-600 hover:bg-red-500/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete Permanently
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Files Grid */}
          {files.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Files
              </h2>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                {files.map((file) => {
                  const isSelected = selectedFileIds.has(file.id);
                  const menuKey = `file:${file.id}`;
                  return (
                    <div
                      key={file.id}
                      className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-[var(--bg-surface)] transition hover:shadow-md ${
                        isSelected
                          ? 'border-blue-600 ring-2 ring-blue-600/20'
                          : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      {/* Thumbnail / Preview Area */}
                      <div
                        onClick={() => view !== 'trash' && openPreview(file, files)}
                        className="relative flex h-36 cursor-pointer items-center justify-center overflow-hidden bg-[var(--bg-subtle)]"
                      >
                        {file.thumbnailDataUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={file.thumbnailDataUrl}
                            alt={file.name}
                            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <FileIcon category={file.category} className="h-9 w-9" withContainer />
                        )}

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFileSelect(file.id);
                          }}
                          className={`absolute left-2.5 top-2.5 rounded-md bg-white/85 p-1 text-zinc-700 shadow-xs backdrop-blur transition dark:bg-zinc-900/85 dark:text-zinc-200 ${
                            isSelected ? 'opacity-100 text-blue-600' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          {isSelected ? (
                            <CheckSquare className="h-4 w-4" />
                          ) : (
                            <Square className="h-4 w-4" />
                          )}
                        </button>

                        {file.partCount > 1 && (
                          <span className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">
                            {file.partCount} parts
                          </span>
                        )}
                      </div>

                      {/* Card Footer */}
                      <div className="flex items-start justify-between gap-2 p-3.5">
                        <div
                          onClick={() => view !== 'trash' && openPreview(file, files)}
                          className="min-w-0 flex-1 cursor-pointer"
                        >
                          <p className="truncate text-sm font-semibold">{file.name}</p>
                          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                            {formatBytes(file.sizeBytes)} · {formatDateShort(file.createdAt)}
                          </p>
                          {file.tags.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1">
                              {file.tags.slice(0, 3).map((t) => (
                                <span
                                  key={t.id}
                                  className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{ backgroundColor: `${t.color}20`, color: t.color }}
                                >
                                  {t.name}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-0.5">
                          {file.isStarred && (
                            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuId(openMenuId === menuKey ? null : menuKey);
                            }}
                            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                          >
                            <MoreVertical className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {openMenuId === menuKey && (
                        <FileContextMenu
                          file={file}
                          inTrash={view === 'trash'}
                          onClose={() => setOpenMenuId(null)}
                          onPreview={() => openPreview(file, files)}
                          onShare={() => openShare(file)}
                          onRename={() =>
                            setRenameModal({ type: 'file', id: file.id, name: file.name })
                          }
                          onMove={() => openMoveDialog([file.id], [], file.name)}
                          onEditTags={() => setTagModalFile(file)}
                          onMutated={async () => {
                            bumpRefresh();
                            await refreshStats();
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      ) : (
        /* List View */
        <div className="overflow-visible rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              <tr>
                <th className="w-10 px-4 py-3" />
                <th className="px-3 py-3">Name</th>
                <th className="hidden px-3 py-3 sm:table-cell">Type</th>
                <th className="hidden px-3 py-3 md:table-cell">Size</th>
                <th className="hidden px-3 py-3 lg:table-cell">Uploaded</th>
                <th className="w-16 px-3 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {folders.map((folder) => {
                const isSelected = selectedFolderIds.has(folder.id);
                const menuKey = `folder-list:${folder.id}`;
                return (
                  <tr
                    key={folder.id}
                    className="group relative hover:bg-[var(--bg-subtle)]/70"
                  >
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleFolderSelect(folder.id)}
                        className="text-[var(--text-muted)]"
                      >
                        {isSelected ? (
                          <CheckSquare className="h-4 w-4 text-blue-600" />
                        ) : (
                          <Square className="h-4 w-4" />
                        )}
                      </button>
                    </td>
                    <td className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => {
                          if (view !== 'trash') {
                            clearSearch();
                            setActiveFolderId(folder.id);
                          }
                        }}
                        className="flex items-center gap-2.5 text-sm font-semibold hover:text-blue-600"
                      >
                        <FolderIcon className="h-4 w-4 shrink-0 fill-blue-500/20 text-blue-600" />
                        <span className="truncate">{folder.name}</span>
                        {folder.isStarred && (
                          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                        )}
                      </button>
                    </td>
                    <td className="hidden px-3 py-3 text-[var(--text-secondary)] sm:table-cell">
                      Folder
                    </td>
                    <td className="hidden px-3 py-3 text-[var(--text-secondary)] md:table-cell">
                      {(folder._count?.children ?? 0) + (folder._count?.files ?? 0)} items
                    </td>
                    <td className="hidden px-3 py-3 text-[var(--text-secondary)] lg:table-cell">
                      {formatDateShort(folder.createdAt)}
                    </td>
                    <td className="relative px-3 py-3 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuId(openMenuId === menuKey ? null : menuKey);
                        }}
                        className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>
                      {openMenuId === menuKey && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-4 top-10 z-30 w-44 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-left text-xs shadow-lg"
                        >
                          {view !== 'trash' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setRenameModal({ type: 'folder', id: folder.id, name: folder.name });
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Rename
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  openMoveDialog([], [folder.id], folder.name);
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
                              >
                                <FolderInput className="h-3.5 w-3.5" />
                                Move
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenMenuId(null);
                                  await api.trashFolder(folder.id);
                                  bumpRefresh();
                                  await refreshStats();
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-red-600 hover:bg-red-500/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Trash
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenMenuId(null);
                                  await api.restoreFolder(folder.id);
                                  bumpRefresh();
                                  await refreshStats();
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Restore
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  setOpenMenuId(null);
                                  if (!window.confirm('Delete folder & nested files permanently?')) return;
                                  await api.deleteFolderPermanently(folder.id);
                                  bumpRefresh();
                                  await refreshStats();
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-red-600 hover:bg-red-500/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete Forever
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}

              {files.map((file) => {
                const isSelected = selectedFileIds.has(file.id);
                const menuKey = `file-list:${file.id}`;
                return (
                  <tr key={file.id} className="group relative hover:bg-[var(--bg-subtle)]/70">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleFileSelect(file.id)}
                        className="text-[var(--text-muted)]"
                      >
                        {isSelected ? (
                          <CheckSquare className="h-4 w-4 text-blue-600" />
                        ) : (
                          <Square className="h-4 w-4" />
                        )}
                      </button>
                    </td>
                    <td className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => view !== 'trash' && openPreview(file, files)}
                        className="flex items-center gap-2.5 text-left text-sm font-medium hover:text-blue-600"
                      >
                        <FileIcon category={file.category} className="h-4 w-4 shrink-0" />
                        <span className="max-w-xs truncate">{file.name}</span>
                        {file.isStarred && (
                          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                        )}
                      </button>
                    </td>
                    <td className="hidden px-3 py-3 text-[var(--text-secondary)] sm:table-cell">
                      {CATEGORY_META[file.category].label}
                    </td>
                    <td className="hidden px-3 py-3 font-mono text-[var(--text-secondary)] md:table-cell">
                      {formatBytes(file.sizeBytes)}
                    </td>
                    <td className="hidden px-3 py-3 text-[var(--text-secondary)] lg:table-cell">
                      {formatDateShort(file.createdAt)}
                    </td>
                    <td className="relative px-3 py-3 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuId(openMenuId === menuKey ? null : menuKey);
                        }}
                        className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>
                      {openMenuId === menuKey && (
                        <FileContextMenu
                          file={file}
                          inTrash={view === 'trash'}
                          onClose={() => setOpenMenuId(null)}
                          onPreview={() => openPreview(file, files)}
                          onShare={() => openShare(file)}
                          onRename={() =>
                            setRenameModal({ type: 'file', id: file.id, name: file.name })
                          }
                          onMove={() => openMoveDialog([file.id], [], file.name)}
                          onEditTags={() => setTagModalFile(file)}
                          onMutated={async () => {
                            bumpRefresh();
                            await refreshStats();
                          }}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Rename Modal */}
      {renameModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmRename}
            className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-xl"
          >
            <h3 className="text-base font-semibold">
              Rename {renameModal.type === 'folder' ? 'Folder' : 'File'}
            </h3>
            <input
              type="text"
              required
              autoFocus
              value={renameModal.name}
              onChange={(e) => setRenameModal({ ...renameModal, name: e.target.value })}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-600"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameModal(null)}
                className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={actionBusy}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move Modal */}
      {moveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="truncate text-base font-semibold">Move {moveModal.title}</h3>
              <button
                type="button"
                onClick={() => setMoveModal(null)}
                className="rounded-lg p-1 text-[var(--text-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1 text-xs">
              <button
                type="button"
                onClick={() => void loadMoveFolders(null)}
                className="rounded-md px-2 py-1 font-semibold hover:bg-[var(--bg-subtle)]"
              >
                My Drive
              </button>
              {moveTrail.map((b) => (
                <div key={b.id} className="flex items-center gap-1">
                  <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <button
                    type="button"
                    onClick={() => void loadMoveFolders(b.id)}
                    className="rounded-md px-2 py-1 font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    {b.name}
                  </button>
                </div>
              ))}
            </div>

            <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-[var(--border-subtle)] p-2">
              {moveDestList.filter((f) => !moveModal.folderIds.includes(f.id)).length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--text-muted)]">No subfolders here</p>
              ) : (
                moveDestList
                  .filter((f) => !moveModal.folderIds.includes(f.id))
                  .map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => void loadMoveFolders(f.id)}
                      className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium hover:bg-[var(--bg-subtle)]"
                    >
                      <FolderIcon className="h-4 w-4 text-blue-600" />
                      {f.name}
                    </button>
                  ))
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMoveModal(null)}
                className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleConfirmMove()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white"
              >
                {actionBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Move Here
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Assign Tags Modal */}
      {tagModalFile && (
        <TagAssignModal
          file={tagModalFile}
          allTags={tags}
          onClose={() => setTagModalFile(null)}
          onSaved={() => {
            setTagModalFile(null);
            bumpRefresh();
          }}
        />
      )}
    </div>
  );
}

function FileContextMenu({
  file,
  inTrash,
  onClose,
  onPreview,
  onShare,
  onRename,
  onMove,
  onEditTags,
  onMutated,
}: {
  file: FileDto;
  inTrash: boolean;
  onClose: () => void;
  onPreview: () => void;
  onShare: () => void;
  onRename: () => void;
  onMove: () => void;
  onEditTags: () => void;
  onMutated: () => Promise<void>;
}) {
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="absolute right-3 bottom-11 z-30 w-48 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-left text-xs shadow-xl"
    >
      {!inTrash ? (
        <>
          <button
            type="button"
            onClick={() => {
              onClose();
              onPreview();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Eye className="h-3.5 w-3.5" />
            Preview
          </button>
          <a
            href={getFileDownloadUrl(file.id)}
            onClick={onClose}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Download className="h-3.5 w-3.5" />
            Download
          </a>
          <button
            type="button"
            onClick={() => {
              onClose();
              onShare();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Share2 className="h-3.5 w-3.5" />
            Share Link
          </button>
          <button
            type="button"
            onClick={async () => {
              onClose();
              await api.updateFile(file.id, { isStarred: !file.isStarred });
              await onMutated();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Star className="h-3.5 w-3.5" />
            {file.isStarred ? 'Remove Star' : 'Add Star'}
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onEditTags();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <TagIcon className="h-3.5 w-3.5" />
            Manage Tags
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onRename();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Pencil className="h-3.5 w-3.5" />
            Rename
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onMove();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <FolderInput className="h-3.5 w-3.5" />
            Move
          </button>
          <button
            type="button"
            onClick={async () => {
              onClose();
              await api.trashFile(file.id);
              await onMutated();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-red-600 hover:bg-red-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Move to Trash
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={async () => {
              onClose();
              await api.restoreFile(file.id);
              await onMutated();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restore
          </button>
          <button
            type="button"
            onClick={async () => {
              onClose();
              if (!window.confirm('Delete permanently from TeleVault AND Telegram channel?')) return;
              await api.deleteFilePermanently(file.id);
              await onMutated();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-red-600 hover:bg-red-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete Permanently
          </button>
        </>
      )}
    </div>
  );
}

function TagAssignModal({
  file,
  allTags,
  onClose,
  onSaved,
}: {
  file: FileDto;
  allTags: Array<{ id: string; name: string; color: string }>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set(file.tags.map((t) => t.id)));
  const [saving, setSaving] = useState(false);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.updateFile(file.id, { tagIds: [...selected] });
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold">Tags for {file.name}</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-[var(--text-muted)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        {allTags.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">
            Create tags from the sidebar first using the + button next to Tags.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {allTags.map((t) => {
              const active = selected.has(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => toggle(t.id)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                    active ? 'border-transparent text-white' : 'border-[var(--border-subtle)]'
                  }`}
                  style={active ? { backgroundColor: t.color } : undefined}
                >
                  {t.name}
                </button>
              );
            })}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Save Tags
          </button>
        </div>
      </div>
    </div>
  );
}
