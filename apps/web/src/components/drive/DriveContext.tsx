'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import type {
  DriveStatsDto,
  FileCategory,
  FileDto,
  TagDto,
  UserDto,
} from '@televault/shared';
import { api } from '@/lib/api';
import { uploadManager, type UploadTaskItem } from '@/lib/uploader';

export interface SearchFilterState {
  q: string;
  category?: FileCategory;
  tagIds: string[];
  minSize?: string;
  maxSize?: string;
  starredOnly: boolean;
}

interface DriveContextValue {
  user: UserDto | null;
  loadingUser: boolean;
  stats: DriveStatsDto | null;
  tags: TagDto[];
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  viewMode: 'grid' | 'list';
  setViewMode: (m: 'grid' | 'list') => void;
  sortField: 'name' | 'sizeBytes' | 'createdAt' | 'updatedAt';
  setSortField: (s: 'name' | 'sizeBytes' | 'createdAt' | 'updatedAt') => void;
  sortOrder: 'asc' | 'desc';
  setSortOrder: (o: 'asc' | 'desc') => void;
  activeFolderId: string | null;
  setActiveFolderId: (id: string | null) => void;
  searchFilters: SearchFilterState;
  setSearchFilters: React.Dispatch<React.SetStateAction<SearchFilterState>>;
  hasActiveSearch: boolean;
  clearSearch: () => void;
  uploadItems: UploadTaskItem[];
  enqueueUpload: (files: File[], targetFolderId?: string | null) => void;
  triggerFilePicker: (targetFolderId?: string | null) => void;
  newFolderOpen: boolean;
  setNewFolderOpen: (open: boolean) => void;
  previewState: { file: FileDto; list: FileDto[] } | null;
  openPreview: (file: FileDto, list?: FileDto[]) => void;
  closePreview: () => void;
  shareTarget: FileDto | null;
  openShare: (file: FileDto) => void;
  closeShare: () => void;
  refreshStats: () => Promise<void>;
  refreshTags: () => Promise<void>;
  refreshUser: () => Promise<void>;
  refreshNonce: number;
  bumpRefresh: () => void;
}

const DriveContext = createContext<DriveContextValue | null>(null);

const DEFAULT_FILTERS: SearchFilterState = {
  q: '',
  category: undefined,
  tagIds: [],
  minSize: undefined,
  maxSize: undefined,
  starredOnly: false,
};

export function DriveProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<UserDto | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [stats, setStats] = useState<DriveStatsDto | null>(null);
  const [tags, setTags] = useState<TagDto[]>([]);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [sortField, setSortField] = useState<'name' | 'sizeBytes' | 'createdAt' | 'updatedAt'>('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [searchFilters, setSearchFilters] = useState<SearchFilterState>(DEFAULT_FILTERS);
  const [uploadItems, setUploadItems] = useState<UploadTaskItem[]>([]);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [previewState, setPreviewState] = useState<{ file: FileDto; list: FileDto[] } | null>(null);
  const [shareTarget, setShareTarget] = useState<FileDto | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pickerFolderRef = useRef<string | null>(null);

  const bumpRefresh = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      const s = await api.getStats();
      setStats(s);
    } catch {
      // ignore
    }
  }, []);

  const refreshTags = useCallback(async () => {
    try {
      const res = await api.listTags();
      setTags(res.tags);
    } catch {
      // ignore
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const res = await api.getMe();
      setUser(res.user);
      if (!res.user.hasStorageChannel) {
        router.replace('/onboarding');
      }
    } catch {
      router.replace('/login');
    } finally {
      setLoadingUser(false);
    }
  }, [router]);

  useEffect(() => {
    const savedTheme = typeof window !== 'undefined' ? localStorage.getItem('tv_theme') : null;
    if (savedTheme === 'dark') {
      setTheme('dark');
      document.documentElement.classList.add('dark');
    }
    const savedView = typeof window !== 'undefined' ? localStorage.getItem('tv_view') : null;
    if (savedView === 'list' || savedView === 'grid') {
      setViewMode(savedView);
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'light' ? 'dark' : 'light';
      localStorage.setItem('tv_theme', next);
      document.documentElement.classList.toggle('dark', next === 'dark');
      return next;
    });
  }, []);

  const handleSetViewMode = useCallback((m: 'grid' | 'list') => {
    setViewMode(m);
    localStorage.setItem('tv_view', m);
  }, []);

  useEffect(() => {
    void refreshUser();
    void refreshStats();
    void refreshTags();
  }, [refreshUser, refreshStats, refreshTags]);

  useEffect(() => {
    const unsub1 = uploadManager.subscribe(setUploadItems);
    const unsub2 = uploadManager.onFileCompleted(() => {
      bumpRefresh();
      void refreshStats();
    });
    return () => {
      unsub1();
      unsub2();
    };
  }, [bumpRefresh, refreshStats]);

  const enqueueUpload = useCallback(
    (files: File[], targetFolderId?: string | null) => {
      if (files.length === 0) return;
      const folder = targetFolderId !== undefined ? targetFolderId : activeFolderId;
      uploadManager.enqueue(files, folder);
    },
    [activeFolderId],
  );

  const triggerFilePicker = useCallback(
    (targetFolderId?: string | null) => {
      pickerFolderRef.current = targetFolderId !== undefined ? targetFolderId : activeFolderId;
      fileInputRef.current?.click();
    },
    [activeFolderId],
  );

  const hasActiveSearch = Boolean(
    searchFilters.q.trim() ||
      searchFilters.category ||
      searchFilters.tagIds.length > 0 ||
      searchFilters.minSize ||
      searchFilters.maxSize ||
      searchFilters.starredOnly,
  );

  const clearSearch = useCallback(() => {
    setSearchFilters(DEFAULT_FILTERS);
  }, []);

  const openPreview = useCallback((file: FileDto, list?: FileDto[]) => {
    setPreviewState({ file, list: list ?? [file] });
  }, []);

  const closePreview = useCallback(() => {
    setPreviewState(null);
  }, []);

  const openShare = useCallback((file: FileDto) => {
    setShareTarget(file);
  }, []);

  const closeShare = useCallback(() => {
    setShareTarget(null);
  }, []);

  return (
    <DriveContext.Provider
      value={{
        user,
        loadingUser,
        stats,
        tags,
        theme,
        toggleTheme,
        viewMode,
        setViewMode: handleSetViewMode,
        sortField,
        setSortField,
        sortOrder,
        setSortOrder,
        activeFolderId,
        setActiveFolderId,
        searchFilters,
        setSearchFilters,
        hasActiveSearch,
        clearSearch,
        uploadItems,
        enqueueUpload,
        triggerFilePicker,
        newFolderOpen,
        setNewFolderOpen,
        previewState,
        openPreview,
        closePreview,
        shareTarget,
        openShare,
        closeShare,
        refreshStats,
        refreshTags,
        refreshUser,
        refreshNonce,
        bumpRefresh,
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          if (picked.length > 0) {
            enqueueUpload(picked, pickerFolderRef.current);
          }
          e.target.value = '';
        }}
      />
      {children}
    </DriveContext.Provider>
  );
}

export function useDrive(): DriveContextValue {
  const ctx = useContext(DriveContext);
  if (!ctx) throw new Error('useDrive must be used inside DriveProvider');
  return ctx;
}
