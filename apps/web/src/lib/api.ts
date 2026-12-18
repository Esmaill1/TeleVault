import type {
  BotWorkerDto,
  BreadcrumbItem,
  BrowseResponseDto,
  ChannelDto,
  ColabWorkerStatusDto,
  DriveStatsDto,
  FileCategory,
  FileDto,
  FolderDto,
  GoogleDriveItemDto,
  GoogleStatusDto,
  PublicShareInfoDto,
  SearchResponseDto,
  ShareLinkDto,
  TagDto,
  TelegramDialogChannelDto,
  TransferJobDto,
  UploadInitResponseDto,
  UploadStatusDto,
  UserDto,
} from '@televault/shared';

export function getApiBase(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (!configured) return '';
  return configured.replace(/\/+$/, '');
}

const TOKEN_STORAGE_KEY = 'tv_token';
const SHARE_UNLOCK_PREFIX = 'tv_share_unlock_';

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore storage errors
  }
}

export function clearStoredToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function getShareUnlockToken(shareToken: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(`${SHARE_UNLOCK_PREFIX}${shareToken}`);
  } catch {
    return null;
  }
}

function setShareUnlockToken(shareToken: string, unlockToken: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(`${SHARE_UNLOCK_PREFIX}${shareToken}`, unlockToken);
  } catch {
    // ignore
  }
}

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${getApiBase()}${path}`;
  const headers = new Headers(init?.headers);
  if (
    init?.body &&
    !(init.body instanceof FormData) &&
    !(init.body instanceof Blob) &&
    !(init.body instanceof ArrayBuffer) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const token = getStoredToken();
  if (token && !headers.has('Authorization') && !path.startsWith('/api/public/')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/public/')) {
      clearStoredToken();
    }
    let message = `Request failed (${res.status})`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) message = json.error;
    } catch {
      // ignore non-json error
    }
    throw new ApiError(message, res.status);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function getFileStreamUrl(fileId: string): string {
  const base = `${getApiBase()}/api/files/${fileId}/stream`;
  const token = getStoredToken();
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export function getFileDownloadUrl(fileId: string): string {
  const base = `${getApiBase()}/api/files/${fileId}/download`;
  const token = getStoredToken();
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export function getPublicShareStreamUrl(token: string): string {
  const base = `${getApiBase()}/api/public/shares/${token}/stream`;
  const unlock = getShareUnlockToken(token);
  return unlock ? `${base}?unlock=${encodeURIComponent(unlock)}` : base;
}

export function getPublicShareDownloadUrl(token: string): string {
  const base = `${getApiBase()}/api/public/shares/${token}/download`;
  const unlock = getShareUnlockToken(token);
  return unlock ? `${base}?unlock=${encodeURIComponent(unlock)}` : base;
}

export const api = {
  // Auth
  startQrLogin: () =>
    apiFetch<{ loginId: string; qrUrl: string; expiresAt?: string }>('/api/auth/qr/start', {
      method: 'POST',
    }),
  pollQrStatus: async (loginId: string) => {
    const res = await apiFetch<{
      status: 'WAITING' | 'SCANNED' | 'PASSWORD_REQUIRED' | 'AUTHENTICATED' | 'EXPIRED' | 'ERROR';
      qrUrl?: string;
      expiresAt?: string;
      user?: UserDto;
      token?: string;
      error?: string;
    }>(`/api/auth/qr/${loginId}/status`);
    if (res.token) setStoredToken(res.token);
    return res;
  },
  sendPhoneCode: async (phone: string) => {
    const res = await apiFetch<{
      status: string;
      loginId?: string;
      deliveryType?: string;
      user?: UserDto;
      token?: string;
    }>('/api/auth/phone/send-code', { method: 'POST', body: JSON.stringify({ phone }) });
    if (res.token) setStoredToken(res.token);
    return res;
  },
  verifyPhoneCode: async (loginId: string, code: string) => {
    const res = await apiFetch<{
      status: 'AUTHENTICATED' | 'PASSWORD_REQUIRED';
      loginId?: string;
      user?: UserDto;
      token?: string;
    }>('/api/auth/phone/verify', { method: 'POST', body: JSON.stringify({ loginId, code }) });
    if (res.token) setStoredToken(res.token);
    return res;
  },
  verify2FA: async (loginId: string, password: string) => {
    const res = await apiFetch<{ status: 'AUTHENTICATED'; user: UserDto; token?: string }>(
      '/api/auth/2fa/verify',
      {
        method: 'POST',
        body: JSON.stringify({ loginId, password }),
      },
    );
    if (res.token) setStoredToken(res.token);
    return res;
  },
  getMe: () => apiFetch<{ user: UserDto }>('/api/auth/me'),
  logout: async () => {
    try {
      return await apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      clearStoredToken();
    }
  },

  // Channels & Bots
  listChannels: (discover = false) =>
    apiFetch<{ channels: ChannelDto[]; discovered?: TelegramDialogChannelDto[] }>(
      `/api/channels${discover ? '?discover=true' : ''}`,
    ),
  createChannel: (title: string, about?: string) =>
    apiFetch<{ channel: ChannelDto }>('/api/channels/create', {
      method: 'POST',
      body: JSON.stringify({ title, about }),
    }),
  selectChannel: (payload: {
    telegramChannelId: string;
    accessHash: string;
    title: string;
    setAsDefault?: boolean;
  }) =>
    apiFetch<{ channel: ChannelDto }>('/api/channels/select', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setDefaultChannel: (id: string) =>
    apiFetch<{ channel: ChannelDto }>(`/api/channels/${id}/default`, { method: 'PATCH' }),

  listBots: () => apiFetch<{ bots: BotWorkerDto[] }>('/api/bots'),
  addBot: (token: string, storageChannelId?: string) =>
    apiFetch<{ bot: BotWorkerDto; linkedChannels: number }>('/api/bots', {
      method: 'POST',
      body: JSON.stringify({ token, storageChannelId }),
    }),
  deleteBot: (id: string) => apiFetch<{ ok: boolean }>(`/api/bots/${id}`, { method: 'DELETE' }),

  // Drive & Search
  browseDrive: (params: {
    folderId?: string | null;
    view?: 'drive' | 'recent' | 'starred' | 'trash';
    sort?: 'name' | 'sizeBytes' | 'createdAt' | 'updatedAt';
    order?: 'asc' | 'desc';
  }) => {
    const sp = new URLSearchParams();
    if (params.folderId) sp.set('folderId', params.folderId);
    if (params.view) sp.set('view', params.view);
    if (params.sort) sp.set('sort', params.sort);
    if (params.order) sp.set('order', params.order);
    return apiFetch<BrowseResponseDto>(`/api/drive/browse?${sp.toString()}`);
  },
  searchDrive: (params: {
    q?: string;
    category?: FileCategory;
    tagIds?: string[];
    minSize?: string;
    maxSize?: string;
    dateFrom?: string;
    dateTo?: string;
    starredOnly?: boolean;
  }) => {
    const sp = new URLSearchParams();
    if (params.q) sp.set('q', params.q);
    if (params.category) sp.set('category', params.category);
    if (params.tagIds && params.tagIds.length > 0) sp.set('tagIds', params.tagIds.join(','));
    if (params.minSize) sp.set('minSize', params.minSize);
    if (params.maxSize) sp.set('maxSize', params.maxSize);
    if (params.dateFrom) sp.set('dateFrom', params.dateFrom);
    if (params.dateTo) sp.set('dateTo', params.dateTo);
    if (params.starredOnly) sp.set('starredOnly', 'true');
    return apiFetch<SearchResponseDto>(`/api/drive/search?${sp.toString()}`);
  },
  getStats: () => apiFetch<DriveStatsDto>('/api/drive/stats'),

  // Folders
  createFolder: (name: string, parentId: string | null) =>
    apiFetch<{ folder: FolderDto }>('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ name, parentId }),
    }),
  updateFolder: (id: string, data: { name?: string; parentId?: string | null; isStarred?: boolean }) =>
    apiFetch<{ folder: FolderDto }>(`/api/folders/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  trashFolder: (id: string) =>
    apiFetch<{ folder: FolderDto }>(`/api/folders/${id}/trash`, { method: 'POST' }),
  restoreFolder: (id: string) =>
    apiFetch<{ folder: FolderDto }>(`/api/folders/${id}/restore`, { method: 'POST' }),
  deleteFolderPermanently: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/folders/${id}`, { method: 'DELETE' }),

  // Files
  updateFile: (
    id: string,
    data: { name?: string; folderId?: string | null; isStarred?: boolean; tagIds?: string[] },
  ) =>
    apiFetch<{ file: FileDto }>(`/api/files/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  trashFile: (id: string) =>
    apiFetch<{ file: FileDto }>(`/api/files/${id}/trash`, { method: 'POST' }),
  restoreFile: (id: string) =>
    apiFetch<{ file: FileDto }>(`/api/files/${id}/restore`, { method: 'POST' }),
  deleteFilePermanently: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/files/${id}`, { method: 'DELETE' }),
  emptyTrash: () =>
    apiFetch<{ ok: boolean; purgedFiles: number; purgedFolders: number }>('/api/drive/trash/empty', {
      method: 'POST',
    }),
  batchTrash: (fileIds: string[], folderIds: string[]) =>
    apiFetch<{ ok: boolean }>('/api/drive/batch/trash', {
      method: 'POST',
      body: JSON.stringify({ fileIds, folderIds }),
    }),
  batchMove: (fileIds: string[], folderIds: string[], targetFolderId: string | null) =>
    apiFetch<{ ok: boolean }>('/api/drive/batch/move', {
      method: 'POST',
      body: JSON.stringify({ fileIds, folderIds, targetFolderId }),
    }),

  // Tags
  listTags: () => apiFetch<{ tags: TagDto[] }>('/api/tags'),
  createTag: (name: string, color: string) =>
    apiFetch<{ tag: TagDto }>('/api/tags', {
      method: 'POST',
      body: JSON.stringify({ name, color }),
    }),
  deleteTag: (id: string) => apiFetch<{ ok: boolean }>(`/api/tags/${id}`, { method: 'DELETE' }),

  // Shares
  listShares: () => apiFetch<{ shares: ShareLinkDto[] }>('/api/shares'),
  createShare: (payload: {
    fileId: string;
    password?: string;
    expiresAt?: string;
    maxDownloads?: number;
  }) =>
    apiFetch<{ share: ShareLinkDto }>('/api/shares', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  revokeShare: (id: string) => apiFetch<{ ok: boolean }>(`/api/shares/${id}`, { method: 'DELETE' }),

  // Public Shares
  getPublicShare: (token: string) => {
    const unlock = getShareUnlockToken(token);
    return apiFetch<PublicShareInfoDto>(`/api/public/shares/${token}`, {
      headers: unlock ? { 'X-Share-Unlock': unlock } : undefined,
    });
  },
  unlockPublicShare: async (token: string, password: string) => {
    const res = await apiFetch<{ ok: boolean; unlockToken?: string }>(
      `/api/public/shares/${token}/unlock`,
      {
        method: 'POST',
        body: JSON.stringify({ password }),
      },
    );
    if (res.unlockToken) setShareUnlockToken(token, res.unlockToken);
    return res;
  },

  // Uploads
  initUpload: (payload: {
    fileName: string;
    mimeType: string;
    totalSize: string;
    folderId: string | null;
  }) =>
    apiFetch<UploadInitResponseDto>('/api/uploads/init', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  completeUpload: (uploadId: string) =>
    apiFetch<UploadStatusDto>(`/api/uploads/${uploadId}/complete`, { method: 'POST' }),
  getUploadStatus: (uploadId: string) =>
    apiFetch<UploadStatusDto>(`/api/uploads/${uploadId}/status`),
  abortUpload: (uploadId: string) =>
    apiFetch<{ ok: boolean }>(`/api/uploads/${uploadId}`, { method: 'DELETE' }),

  // Google Drive Import
  getGoogleStatus: () => apiFetch<GoogleStatusDto>('/api/integrations/google/status'),
  getGoogleAuthUrl: (returnTo?: string) =>
    apiFetch<{ url: string }>('/api/integrations/google/auth-url', {
      method: 'POST',
      body: JSON.stringify({ returnTo }),
    }),
  disconnectGoogle: () =>
    apiFetch<{ ok: boolean }>('/api/integrations/google/disconnect', { method: 'DELETE' }),
  listGoogleFiles: (params: { folderId?: string; q?: string; pageToken?: string } = {}) => {
    const sp = new URLSearchParams();
    if (params.folderId) sp.set('folderId', params.folderId);
    if (params.q) sp.set('q', params.q);
    if (params.pageToken) sp.set('pageToken', params.pageToken);
    return apiFetch<{
      items: GoogleDriveItemDto[];
      nextPageToken: string | null;
      breadcrumbs: BreadcrumbItem[];
    }>(`/api/integrations/google/files?${sp.toString()}`);
  },
  startGoogleTransfer: (payload: {
    items: Array<{ id: string; name: string; mimeType: string; sizeBytes?: string }>;
    targetFolderId: string | null;
    useColabWorker?: boolean;
  }) =>
    apiFetch<{ job: TransferJobDto }>('/api/integrations/google/transfers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listGoogleTransfers: () => apiFetch<{ jobs: TransferJobDto[] }>('/api/integrations/google/transfers'),
  cancelGoogleTransfer: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/integrations/google/transfers/${id}/cancel`, {
      method: 'POST',
    }),
  connectColabWorker: (workerLink: string) =>
    apiFetch<{ colabWorker: ColabWorkerStatusDto }>('/api/integrations/google/worker', {
      method: 'POST',
      body: JSON.stringify({ workerLink }),
    }),
  disconnectColabWorker: () =>
    apiFetch<{ ok: boolean }>('/api/integrations/google/worker', { method: 'DELETE' }),
};
