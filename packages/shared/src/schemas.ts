import { z } from 'zod';
import type { FileCategory, PreviewType } from './mime.js';

export const FileCategorySchema = z.enum([
  'IMAGE',
  'VIDEO',
  'AUDIO',
  'DOCUMENT',
  'ARCHIVE',
  'CODE',
  'OTHER',
]);

// --- Auth Schemas ---
export const PhoneSendCodeSchema = z.object({
  phone: z.string().trim().min(6).max(32),
});

export const PhoneVerifySchema = z.object({
  loginId: z.string().min(1),
  code: z.string().trim().min(3).max(16),
});

export const TwoFactorVerifySchema = z.object({
  loginId: z.string().min(1),
  password: z.string().min(1),
});

// --- Channel & Bot Schemas ---
export const CreateChannelSchema = z.object({
  title: z.string().trim().min(1).max(128).default('TeleVault Storage'),
  about: z
    .string()
    .trim()
    .max(255)
    .optional()
    .default('Private cloud drive storage managed by TeleVault.'),
});

export const SelectChannelSchema = z.object({
  telegramChannelId: z.string().min(1),
  accessHash: z.string().min(1),
  title: z.string().trim().min(1).max(128),
  setAsDefault: z.boolean().optional().default(true),
});

export const AddBotWorkerSchema = z.object({
  token: z
    .string()
    .trim()
    .regex(/^\d+:[A-Za-z0-9_-]{20,}$/, 'Invalid Telegram BotFather token format'),
  storageChannelId: z.string().optional(),
});

// --- Folder & File Schemas ---
export const CreateFolderSchema = z.object({
  name: z.string().trim().min(1).max(255),
  parentId: z.string().nullable().optional().default(null),
});

export const UpdateFolderSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  parentId: z.string().nullable().optional(),
  isStarred: z.boolean().optional(),
});

export const UpdateFileSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  folderId: z.string().nullable().optional(),
  isStarred: z.boolean().optional(),
  tagIds: z.array(z.string()).optional(),
});

export const BatchActionSchema = z.object({
  fileIds: z.array(z.string()).default([]),
  folderIds: z.array(z.string()).default([]),
  targetFolderId: z.string().nullable().optional(),
  isStarred: z.boolean().optional(),
});

// --- Search & Browse Schemas ---
export const BrowseViewSchema = z.enum(['drive', 'recent', 'starred', 'trash']);
export const SortFieldSchema = z.enum(['name', 'sizeBytes', 'createdAt', 'updatedAt']);
export const SortOrderSchema = z.enum(['asc', 'desc']);

export const BrowseQuerySchema = z.object({
  folderId: z.string().optional(),
  view: BrowseViewSchema.optional().default('drive'),
  sort: SortFieldSchema.optional().default('createdAt'),
  order: SortOrderSchema.optional().default('desc'),
});

export const SearchQuerySchema = z.object({
  q: z.string().trim().optional(),
  category: FileCategorySchema.optional(),
  tagIds: z.string().optional(),
  minSize: z.coerce.bigint().nonnegative().optional(),
  maxSize: z.coerce.bigint().nonnegative().optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  starredOnly: z
    .union([z.literal('true'), z.literal('false'), z.boolean()])
    .optional()
    .transform((v) => v === true || v === 'true'),
  limit: z.coerce.number().int().min(1).max(200).optional().default(60),
  offset: z.coerce.number().int().min(0).optional().default(0),
});

// --- Tags & Shares ---
export const CreateTagSchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .default('#2563eb'),
});

export const CreateShareSchema = z.object({
  fileId: z.string().min(1),
  password: z.string().min(1).max(128).optional(),
  expiresAt: z.string().datetime().optional(),
  maxDownloads: z.coerce.number().int().positive().max(100000).optional(),
});

export const UnlockShareSchema = z.object({
  password: z.string().min(1),
});

// --- Uploads ---
export const InitUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().max(255).optional().default('application/octet-stream'),
  totalSize: z.coerce.bigint().nonnegative(),
  folderId: z.string().nullable().optional().default(null),
  storageChannelId: z.string().optional(),
});

// --- Google Drive Import ---
export const GoogleAuthUrlSchema = z.object({
  returnTo: z.string().trim().optional(),
});

export const ConnectColabWorkerSchema = z.object({
  workerLink: z.string().trim().min(10).max(512),
});

export const StartGoogleTransferSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        name: z.string().trim().min(1).max(255),
        mimeType: z.string().trim().min(1).max(255),
        sizeBytes: z.string().optional(),
      }),
    )
    .min(1)
    .max(200),
  targetFolderId: z.string().nullable().optional().default(null),
  storageChannelId: z.string().optional(),
  useColabWorker: z.boolean().optional().default(true),
});

// --- Serialized DTOs ---
export interface UserDto {
  id: string;
  telegramUserId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  isPremium: boolean;
  hasStorageChannel: boolean;
  defaultChannelId: string | null;
  createdAt: string;
}

export interface ChannelDto {
  id: string;
  telegramChannelId: string;
  title: string;
  isDefault: boolean;
  createdAt: string;
}

export interface TelegramDialogChannelDto {
  telegramChannelId: string;
  accessHash: string;
  title: string;
  username: string | null;
  isCreator: boolean;
  alreadyLinked: boolean;
}

export interface BotWorkerDto {
  id: string;
  botUserId: string;
  username: string;
  isActive: boolean;
  floodWaitUntil: string | null;
  lastUsedAt: string | null;
  channelCount: number;
  createdAt: string;
}

export interface TagDto {
  id: string;
  name: string;
  color: string;
}

export interface FolderDto {
  id: string;
  parentId: string | null;
  name: string;
  isStarred: boolean;
  trashedAt: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: {
    files: number;
    children: number;
  };
}

export interface FilePartDto {
  id: string;
  partIndex: number;
  telegramMessageId: number;
  sizeBytes: string;
  offsetStart: string;
  offsetEnd: string;
}

export interface FileDto {
  id: string;
  folderId: string | null;
  storageChannelId: string;
  storageChannelTitle?: string;
  name: string;
  extension: string | null;
  mimeType: string;
  category: FileCategory;
  previewType: PreviewType;
  sizeBytes: string;
  sha256: string | null;
  thumbnailDataUrl: string | null;
  isStarred: boolean;
  trashedAt: string | null;
  createdAt: string;
  updatedAt: string;
  partCount: number;
  tags: TagDto[];
}

export interface BreadcrumbItem {
  id: string;
  name: string;
}

export interface BrowseResponseDto {
  breadcrumbs: BreadcrumbItem[];
  currentFolder: FolderDto | null;
  folders: FolderDto[];
  files: FileDto[];
}

export interface SearchResponseDto {
  files: FileDto[];
  folders: FolderDto[];
  totalFiles: number;
}

export interface CategoryStatDto {
  category: FileCategory;
  count: number;
  sizeBytes: string;
}

export interface DriveStatsDto {
  totalFiles: number;
  totalFolders: number;
  totalBytes: string;
  activeBotWorkers: number;
  defaultChannel: ChannelDto | null;
  categories: CategoryStatDto[];
}

export interface ShareLinkDto {
  id: string;
  token: string;
  fileId: string;
  fileName: string;
  fileSizeBytes: string;
  fileCategory: FileCategory;
  hasPassword: boolean;
  expiresAt: string | null;
  maxDownloads: number | null;
  downloadCount: number;
  isRevoked: boolean;
  createdAt: string;
}

export interface PublicShareInfoDto {
  token: string;
  fileName: string;
  mimeType: string;
  category: FileCategory;
  previewType: PreviewType;
  sizeBytes: string;
  requiresPassword: boolean;
  unlocked: boolean;
  expired: boolean;
  revoked: boolean;
  limitReached: boolean;
  expiresAt: string | null;
}

export interface UploadInitResponseDto {
  uploadId: string;
  chunkSize: number;
  totalChunks: number;
  receivedChunks: number[];
}

export interface UploadStatusDto {
  uploadId: string;
  status: string;
  phase: 'UPLOADING_CHUNKS' | 'SYNCING_TELEGRAM' | 'COMPLETED' | 'ABORTED' | 'FAILED';
  telegramPercent: number;
  currentPart: number;
  totalParts: number;
  file?: FileDto;
  error?: string;
}

export interface ColabWorkerStatusDto {
  configured: boolean;
  url: string | null;
  online: boolean;
  version?: string;
}

export interface GoogleStatusDto {
  configured: boolean;
  connected: boolean;
  email: string | null;
  callbackUrl: string;
  colabWorker: ColabWorkerStatusDto;
}

export interface GoogleDriveItemDto {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  isWorkspaceFile: boolean;
  exportLabel: string | null;
  sizeBytes: string | null;
  modifiedTime: string | null;
  thumbnailLink: string | null;
}

export interface TransferJobItemDto {
  id: string;
  googleFileId: string;
  name: string;
  mimeType: string;
  sizeBytes: string;
  targetFolderId: string | null;
  status: string;
  progressPercent: number;
  televaultFileId: string | null;
  error: string | null;
}

export interface TransferJobDto {
  id: string;
  status: string;
  workerMode: 'SERVER' | 'COLAB';
  targetFolderId: string | null;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  totalBytes: string;
  transferredBytes: string;
  currentFileName: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  items: TransferJobItemDto[];
}
