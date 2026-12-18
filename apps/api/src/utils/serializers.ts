import {
  classifyFile,
  type BotWorkerDto,
  type ChannelDto,
  type FileCategory,
  type FileDto,
  type FolderDto,
  type ShareLinkDto,
  type TagDto,
  type UserDto,
} from '@televault/shared';
import type {
  BotWorker,
  File,
  FilePart,
  FileTag,
  Folder,
  ShareLink,
  StorageChannel,
  Tag,
  User,
} from '@televault/db';

export function serializeUser(
  user: User & { channels?: StorageChannel[] },
): UserDto {
  const channels = user.channels ?? [];
  const defaultChannel = channels.find((c) => c.isDefault) ?? channels[0] ?? null;

  return {
    id: user.id,
    telegramUserId: user.telegramUserId.toString(),
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    isPremium: user.isPremium,
    hasStorageChannel: channels.length > 0,
    defaultChannelId: defaultChannel?.id ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}

export function serializeChannel(channel: StorageChannel): ChannelDto {
  return {
    id: channel.id,
    telegramChannelId: channel.telegramChannelId.toString(),
    title: channel.title,
    isDefault: channel.isDefault,
    createdAt: channel.createdAt.toISOString(),
  };
}

export function serializeBot(
  bot: BotWorker & { _count?: { channelAccess: number } },
): BotWorkerDto {
  return {
    id: bot.id,
    botUserId: bot.botUserId.toString(),
    username: bot.username,
    isActive: bot.isActive,
    floodWaitUntil: bot.floodWaitUntil ? bot.floodWaitUntil.toISOString() : null,
    lastUsedAt: bot.lastUsedAt ? bot.lastUsedAt.toISOString() : null,
    channelCount: bot._count?.channelAccess ?? 0,
    createdAt: bot.createdAt.toISOString(),
  };
}

export function serializeTag(tag: Tag): TagDto {
  return {
    id: tag.id,
    name: tag.name,
    color: tag.color,
  };
}

export function serializeFolder(
  folder: Folder & { _count?: { files: number; children: number } },
): FolderDto {
  return {
    id: folder.id,
    parentId: folder.parentId,
    name: folder.name,
    isStarred: folder.isStarred,
    trashedAt: folder.trashedAt ? folder.trashedAt.toISOString() : null,
    createdAt: folder.createdAt.toISOString(),
    updatedAt: folder.updatedAt.toISOString(),
    _count: folder._count,
  };
}

export type FileWithRelations = File & {
  parts?: Pick<FilePart, 'id'>[];
  tags?: (FileTag & { tag: Tag })[];
  storageChannel?: Pick<StorageChannel, 'title'>;
};

export function serializeFile(file: FileWithRelations): FileDto {
  const { previewType } = classifyFile(file.name, file.mimeType);

  return {
    id: file.id,
    folderId: file.folderId,
    storageChannelId: file.storageChannelId,
    storageChannelTitle: file.storageChannel?.title,
    name: file.name,
    extension: file.extension,
    mimeType: file.mimeType,
    category: file.category as FileCategory,
    previewType,
    sizeBytes: file.sizeBytes.toString(),
    sha256: file.sha256,
    thumbnailDataUrl: file.thumbnailDataUrl,
    isStarred: file.isStarred,
    trashedAt: file.trashedAt ? file.trashedAt.toISOString() : null,
    createdAt: file.createdAt.toISOString(),
    updatedAt: file.updatedAt.toISOString(),
    partCount: file.parts?.length ?? 1,
    tags: (file.tags ?? []).map((ft) => serializeTag(ft.tag)),
  };
}

export function serializeShareLink(
  share: ShareLink & { file: Pick<File, 'name' | 'sizeBytes' | 'category'> },
): ShareLinkDto {
  return {
    id: share.id,
    token: share.token,
    fileId: share.fileId,
    fileName: share.file.name,
    fileSizeBytes: share.file.sizeBytes.toString(),
    fileCategory: share.file.category as FileCategory,
    hasPassword: Boolean(share.passwordHash),
    expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
    maxDownloads: share.maxDownloads,
    downloadCount: share.downloadCount,
    isRevoked: share.isRevoked,
    createdAt: share.createdAt.toISOString(),
  };
}
