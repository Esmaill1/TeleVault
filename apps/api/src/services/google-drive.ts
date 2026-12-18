import { prisma } from '@televault/db';
import type { BreadcrumbItem, GoogleDriveItemDto } from '@televault/shared';
import { getEnv, getGoogleOAuthConfig, requireMasterKey } from '../config/env.js';
import { decryptSecret, encryptSecret } from '../security/vault.js';
import {
  getGoogleWorkspaceExport,
  GOOGLE_FOLDER_MIME,
  isGoogleWorkspaceFile,
} from './google-drive-utils.js';

export interface GoogleRawFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  thumbnailLink?: string;
  parents?: string[];
  shortcutDetails?: {
    targetId: string;
    targetMimeType: string;
  };
}

interface GoogleListApiResponse {
  files?: GoogleRawFile[];
  nextPageToken?: string;
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function buildGoogleAuthUrl(state: string): string {
  const cfg = getGoogleOAuthConfig(getEnv());
  if (!cfg) {
    throw new Error('Google Drive OAuth is not configured on the server');
  }

  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: 'code',
    scope:
      'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/userinfo.email',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });

  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleCode(code: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  email: string;
}> {
  const cfg = getGoogleOAuthConfig(getEnv());
  if (!cfg) {
    throw new Error('Google Drive OAuth is not configured on the server');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      grant_type: 'authorization_code',
    }),
  });

  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(
      tokenJson.error_description || tokenJson.error || 'Failed to exchange Google OAuth code',
    );
  }

  if (!tokenJson.refresh_token) {
    throw new Error(
      'Google did not return a refresh token. Revoke TeleVault in your Google Account permissions and reconnect.',
    );
  }

  const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  const userJson = (await userRes.json().catch(() => ({}))) as { email?: string };

  const expiresAt = new Date(Date.now() + (tokenJson.expires_in ?? 3600) * 1000);
  return {
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token,
    expiresAt,
    email: userJson.email || 'Google Drive Account',
  };
}

export async function getValidGoogleAccessToken(userId: string): Promise<string> {
  const account = await prisma.googleDriveAccount.findUnique({ where: { userId } });
  if (!account) {
    throw new Error('Google Drive is not connected');
  }

  const masterKey = requireMasterKey(getEnv());
  const refreshThreshold = Date.now() + 2 * 60 * 1000;
  if (account.tokenExpiresAt.getTime() > refreshThreshold) {
    return decryptSecret(account.encryptedAccessToken, masterKey);
  }

  const cfg = getGoogleOAuthConfig(getEnv());
  if (!cfg) {
    throw new Error('Google Drive OAuth credentials are missing');
  }

  const refreshToken = decryptSecret(account.encryptedRefreshToken, masterKey);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !json.access_token) {
    throw new Error(
      json.error_description || json.error || 'Google session expired; reconnect Google Drive',
    );
  }

  const newExpiresAt = new Date(Date.now() + (json.expires_in ?? 3600) * 1000);
  await prisma.googleDriveAccount.update({
    where: { userId },
    data: {
      encryptedAccessToken: encryptSecret(json.access_token, masterKey),
      tokenExpiresAt: newExpiresAt,
    },
  });

  return json.access_token;
}

export function mapGoogleFileToDto(file: GoogleRawFile): GoogleDriveItemDto {
  const isFolder = file.mimeType === GOOGLE_FOLDER_MIME;
  const exportSpec = getGoogleWorkspaceExport(file.mimeType);
  return {
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
    isFolder,
    isWorkspaceFile: isGoogleWorkspaceFile(file.mimeType),
    exportLabel: exportSpec?.label ?? null,
    sizeBytes: file.size ?? null,
    modifiedTime: file.modifiedTime ?? null,
    thumbnailLink: file.thumbnailLink ?? null,
  };
}

export async function getGoogleFileMetadata(
  accessToken: string,
  fileId: string,
): Promise<GoogleRawFile> {
  const params = new URLSearchParams({
    fields: 'id,name,mimeType,size,modifiedTime,thumbnailLink,parents,shortcutDetails',
    supportsAllDrives: 'true',
  });
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );

  const json = (await res.json().catch(() => ({}))) as GoogleRawFile & {
    error?: { message?: string };
  };
  if (!res.ok || !json.id) {
    throw new Error(json.error?.message || `Failed to read Google Drive item ${fileId}`);
  }
  return json;
}

export async function buildGoogleBreadcrumbs(
  accessToken: string,
  folderId: string,
): Promise<BreadcrumbItem[]> {
  if (!folderId || folderId === 'root') return [];
  const trail: BreadcrumbItem[] = [];
  let currentId: string | null = folderId;

  for (let depth = 0; depth < 8 && currentId && currentId !== 'root'; depth += 1) {
    try {
      const meta = await getGoogleFileMetadata(accessToken, currentId);
      trail.push({ id: meta.id, name: meta.name });
      currentId = meta.parents?.[0] ?? null;
    } catch {
      break;
    }
  }

  trail.reverse();
  return trail;
}

export async function listGoogleDriveFiles(
  accessToken: string,
  options: {
    folderId?: string;
    q?: string;
    pageToken?: string;
    pageSize?: number;
  } = {},
): Promise<{
  items: GoogleDriveItemDto[];
  nextPageToken: string | null;
  breadcrumbs: BreadcrumbItem[];
}> {
  const folderId = options.folderId?.trim() || 'root';
  const queryParts = ['trashed = false'];

  if (options.q && options.q.trim().length > 0) {
    queryParts.push(`name contains '${escapeDriveQuery(options.q.trim())}'`);
  } else {
    queryParts.push(`'${escapeDriveQuery(folderId)}' in parents`);
  }

  const params = new URLSearchParams({
    q: queryParts.join(' and '),
    fields:
      'nextPageToken,files(id,name,mimeType,size,modifiedTime,thumbnailLink,parents,shortcutDetails)',
    orderBy: 'folder,name',
    pageSize: String(options.pageSize ?? 50),
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  if (options.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  const json = (await res.json().catch(() => ({}))) as GoogleListApiResponse & {
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(json.error?.message || `Google Drive API error (${res.status})`);
  }

  const items = (json.files ?? []).map(mapGoogleFileToDto);
  const breadcrumbs =
    !options.q?.trim() && folderId !== 'root'
      ? await buildGoogleBreadcrumbs(accessToken, folderId)
      : [];

  return {
    items,
    nextPageToken: json.nextPageToken ?? null,
    breadcrumbs,
  };
}
