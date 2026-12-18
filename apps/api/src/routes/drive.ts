import type { FastifyInstance } from 'fastify';
import { prisma } from '@televault/db';
import {
  BatchActionSchema,
  BrowseQuerySchema,
  CreateFolderSchema,
  SearchQuerySchema,
  UpdateFileSchema,
  UpdateFolderSchema,
  type BrowseResponseDto,
  type CategoryStatDto,
  type DriveStatsDto,
  type FileCategory,
} from '@televault/shared';
import { requireAuth } from '../middleware/auth.js';
import { streamFileRange } from '../services/range-stream.js';
import { telegramPool } from '../telegram/client-pool.js';
import { getFloodWaitSeconds } from '../telegram/peer-helpers.js';
import { assertNoFolderCycle, buildBreadcrumbs, type FolderNode } from '../utils/folder-tree.js';
import { serializeChannel, serializeFile, serializeFolder } from '../utils/serializers.js';

async function loadUserFolderMap(userId: string): Promise<Map<string, FolderNode & { trashedAt: Date | null }>> {
  const all = await prisma.folder.findMany({
    where: { userId },
    select: { id: true, name: true, parentId: true, trashedAt: true },
  });
  return new Map(all.map((f) => [f.id, f]));
}

function getEffectiveTrashedFolderIds(
  foldersById: Map<string, FolderNode & { trashedAt: Date | null }>,
): Set<string> {
  const trashed = new Set<string>();
  const memo = new Map<string, boolean>();

  const isFolderOrAncestorTrashed = (id: string, stack = new Set<string>()): boolean => {
    if (memo.has(id)) return memo.get(id)!;
    if (stack.has(id)) return false;
    stack.add(id);

    const node = foldersById.get(id);
    if (!node) {
      memo.set(id, false);
      return false;
    }
    if (node.trashedAt !== null) {
      memo.set(id, true);
      return true;
    }
    const parentTrashed = node.parentId ? isFolderOrAncestorTrashed(node.parentId, stack) : false;
    memo.set(id, parentTrashed);
    return parentTrashed;
  };

  for (const id of foldersById.keys()) {
    if (isFolderOrAncestorTrashed(id)) {
      trashed.add(id);
    }
  }
  return trashed;
}

function collectSubtreeFolderIds(
  rootId: string,
  foldersById: Map<string, FolderNode>,
): string[] {
  const childrenMap = new Map<string, string[]>();
  for (const node of foldersById.values()) {
    if (node.parentId) {
      const list = childrenMap.get(node.parentId) ?? [];
      list.push(node.id);
      childrenMap.set(node.parentId, list);
    }
  }

  const collected: string[] = [];
  const queue: string[] = [rootId];
  const seen = new Set<string>();

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (seen.has(current)) continue;
    seen.add(current);
    collected.push(current);
    const kids = childrenMap.get(current) ?? [];
    for (const k of kids) queue.push(k);
  }
  return collected;
}

async function purgeTelegramMessages(
  userId: string,
  files: Array<{
    storageChannelId: string;
    parts: Array<{ telegramMessageId: number }>;
  }>,
): Promise<void> {
  const msgIdsByChannel = new Map<string, number[]>();
  for (const file of files) {
    const arr = msgIdsByChannel.get(file.storageChannelId) ?? [];
    for (const part of file.parts) {
      arr.push(part.telegramMessageId);
    }
    msgIdsByChannel.set(file.storageChannelId, arr);
  }

  for (const [channelId, messageIds] of msgIdsByChannel.entries()) {
    if (messageIds.length === 0) continue;

    for (let i = 0; i < messageIds.length; i += 100) {
      const batch = messageIds.slice(i, i + 100);
      let preferUser = false;

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const handle = await telegramPool.acquireTransferWorker(userId, channelId, { preferUser });
        try {
          await handle.client.deleteMessagesById(handle.peer, batch, { revoke: true });
          break;
        } catch (err) {
          const flood = getFloodWaitSeconds(err);
          if (flood !== null && handle.kind === 'bot' && handle.botWorkerId) {
            await telegramPool.reportFloodWait(handle.botWorkerId, flood);
            preferUser = true;
            continue;
          }
          // Try user client once if bot lacks permission or hit an issue
          if (handle.kind === 'bot' && attempt === 0) {
            preferUser = true;
            continue;
          }
          // Do not block DB cleanup if Telegram messages were already removed manually
          break;
        } finally {
          handle.release();
        }
      }
    }
  }
}

export async function driveRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/drive/browse', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = BrowseQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid browse query' });
    }

    const { folderId, view, sort, order } = parsed.data;
    const orderBy = { [sort]: order } as Record<string, 'asc' | 'desc'>;
    const folderOrderBy = sort === 'sizeBytes' ? { name: order } : orderBy;

    const folderMap = await loadUserFolderMap(req.userId);
    const trashedFolderIds = getEffectiveTrashedFolderIds(folderMap);

    if (view === 'drive') {
      let currentFolderRecord = null;
      if (folderId) {
        currentFolderRecord = await prisma.folder.findFirst({
          where: { id: folderId, userId: req.userId, trashedAt: null },
        });
        if (!currentFolderRecord || trashedFolderIds.has(currentFolderRecord.id)) {
          return reply.code(404).send({ error: 'Folder not found' });
        }
      }

      const [folders, files] = await Promise.all([
        prisma.folder.findMany({
          where: {
            userId: req.userId,
            parentId: folderId ?? null,
            trashedAt: null,
          },
          include: {
            _count: {
              select: {
                files: { where: { trashedAt: null } },
                children: { where: { trashedAt: null } },
              },
            },
          },
          orderBy: folderOrderBy,
        }),
        prisma.file.findMany({
          where: {
            userId: req.userId,
            folderId: folderId ?? null,
            trashedAt: null,
          },
          include: {
            parts: { select: { id: true } },
            tags: { include: { tag: true } },
            storageChannel: { select: { title: true } },
          },
          orderBy,
        }),
      ]);

      const response: BrowseResponseDto = {
        breadcrumbs: buildBreadcrumbs(folderId ?? null, folderMap),
        currentFolder: currentFolderRecord ? serializeFolder(currentFolderRecord) : null,
        folders: folders.map(serializeFolder),
        files: files.map(serializeFile),
      };
      return reply.send(response);
    }

    if (view === 'recent') {
      const files = await prisma.file.findMany({
        where: {
          userId: req.userId,
          trashedAt: null,
          ...(trashedFolderIds.size > 0
            ? { OR: [{ folderId: null }, { folderId: { notIn: [...trashedFolderIds] } }] }
            : {}),
        },
        include: {
          parts: { select: { id: true } },
          tags: { include: { tag: true } },
          storageChannel: { select: { title: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });

      return reply.send({
        breadcrumbs: [],
        currentFolder: null,
        folders: [],
        files: files.map(serializeFile),
      } satisfies BrowseResponseDto);
    }

    if (view === 'starred') {
      const [folders, files] = await Promise.all([
        prisma.folder.findMany({
          where: {
            userId: req.userId,
            isStarred: true,
            trashedAt: null,
            ...(trashedFolderIds.size > 0 ? { id: { notIn: [...trashedFolderIds] } } : {}),
          },
          include: {
            _count: {
              select: {
                files: { where: { trashedAt: null } },
                children: { where: { trashedAt: null } },
              },
            },
          },
          orderBy: folderOrderBy,
        }),
        prisma.file.findMany({
          where: {
            userId: req.userId,
            isStarred: true,
            trashedAt: null,
            ...(trashedFolderIds.size > 0
              ? { OR: [{ folderId: null }, { folderId: { notIn: [...trashedFolderIds] } }] }
              : {}),
          },
          include: {
            parts: { select: { id: true } },
            tags: { include: { tag: true } },
            storageChannel: { select: { title: true } },
          },
          orderBy,
        }),
      ]);

      return reply.send({
        breadcrumbs: [],
        currentFolder: null,
        folders: folders.map(serializeFolder),
        files: files.map(serializeFile),
      } satisfies BrowseResponseDto);
    }

    // view === 'trash'
    const [folders, files] = await Promise.all([
      prisma.folder.findMany({
        where: { userId: req.userId, trashedAt: { not: null } },
        include: {
          _count: { select: { files: true, children: true } },
        },
        orderBy: { trashedAt: 'desc' },
      }),
      prisma.file.findMany({
        where: { userId: req.userId, trashedAt: { not: null } },
        include: {
          parts: { select: { id: true } },
          tags: { include: { tag: true } },
          storageChannel: { select: { title: true } },
        },
        orderBy: { trashedAt: 'desc' },
      }),
    ]);

    return reply.send({
      breadcrumbs: [],
      currentFolder: null,
      folders: folders.map(serializeFolder),
      files: files.map(serializeFile),
    } satisfies BrowseResponseDto);
  });

  app.get('/api/drive/search', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = SearchQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid search parameters' });
    }

    const { q, category, tagIds, minSize, maxSize, dateFrom, dateTo, starredOnly, limit, offset } =
      parsed.data;

    const folderMap = await loadUserFolderMap(req.userId);
    const trashedFolderIds = getEffectiveTrashedFolderIds(folderMap);

    const parsedTagIds = tagIds
      ? tagIds
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

    const sizeFilter: { gte?: bigint; lte?: bigint } = {};
    if (minSize !== undefined) sizeFilter.gte = minSize;
    if (maxSize !== undefined) sizeFilter.lte = maxSize;

    const createdFilter: { gte?: Date; lte?: Date } = {};
    if (dateFrom) {
      const d = new Date(dateFrom);
      if (!Number.isNaN(d.getTime())) createdFilter.gte = d;
    }
    if (dateTo) {
      const d = new Date(dateTo);
      if (!Number.isNaN(d.getTime())) createdFilter.lte = d;
    }

    const fileWhere = {
      userId: req.userId,
      trashedAt: null,
      ...(trashedFolderIds.size > 0
        ? { OR: [{ folderId: null }, { folderId: { notIn: [...trashedFolderIds] } }] }
        : {}),
      ...(q ? { name: { contains: q, mode: 'insensitive' as const } } : {}),
      ...(category ? { category } : {}),
      ...(starredOnly ? { isStarred: true } : {}),
      ...(Object.keys(sizeFilter).length > 0 ? { sizeBytes: sizeFilter } : {}),
      ...(Object.keys(createdFilter).length > 0 ? { createdAt: createdFilter } : {}),
      ...(parsedTagIds.length > 0
        ? {
            tags: {
              some: {
                tagId: { in: parsedTagIds },
              },
            },
          }
        : {}),
    };

    const includeFolders =
      q && !category && parsedTagIds.length === 0 && minSize === undefined && maxSize === undefined;

    const [files, totalFiles, folders] = await Promise.all([
      prisma.file.findMany({
        where: fileWhere,
        include: {
          parts: { select: { id: true } },
          tags: { include: { tag: true } },
          storageChannel: { select: { title: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      prisma.file.count({ where: fileWhere }),
      includeFolders
        ? prisma.folder.findMany({
            where: {
              userId: req.userId,
              trashedAt: null,
              ...(trashedFolderIds.size > 0 ? { id: { notIn: [...trashedFolderIds] } } : {}),
              name: { contains: q, mode: 'insensitive' as const },
              ...(starredOnly ? { isStarred: true } : {}),
            },
            include: {
              _count: {
                select: {
                  files: { where: { trashedAt: null } },
                  children: { where: { trashedAt: null } },
                },
              },
            },
            take: 25,
          })
        : Promise.resolve([]),
    ]);

    return reply.send({
      files: files.map(serializeFile),
      folders: folders.map(serializeFolder),
      totalFiles,
    });
  });

  app.get('/api/drive/stats', { preHandler: [requireAuth] }, async (req, reply) => {
    const folderMap = await loadUserFolderMap(req.userId);
    const trashedFolderIds = getEffectiveTrashedFolderIds(folderMap);

    const activeFileFilter = {
      userId: req.userId,
      trashedAt: null,
      ...(trashedFolderIds.size > 0
        ? { OR: [{ folderId: null }, { folderId: { notIn: [...trashedFolderIds] } }] }
        : {}),
    };

    const [grouped, totalFolders, activeBotWorkers, defaultChannel] = await Promise.all([
      prisma.file.groupBy({
        by: ['category'],
        where: activeFileFilter,
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      prisma.folder.count({
        where: {
          userId: req.userId,
          trashedAt: null,
          ...(trashedFolderIds.size > 0 ? { id: { notIn: [...trashedFolderIds] } } : {}),
        },
      }),
      prisma.botWorker.count({ where: { userId: req.userId, isActive: true } }),
      prisma.storageChannel.findFirst({
        where: { userId: req.userId },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      }),
    ]);

    let totalFiles = 0;
    let totalBytes = 0n;
    const categories: CategoryStatDto[] = grouped.map((row) => {
      const sum = row._sum.sizeBytes ?? 0n;
      totalFiles += row._count._all;
      totalBytes += sum;
      return {
        category: row.category as FileCategory,
        count: row._count._all,
        sizeBytes: sum.toString(),
      };
    });

    return reply.send({
      totalFiles,
      totalFolders,
      totalBytes: totalBytes.toString(),
      activeBotWorkers,
      defaultChannel: defaultChannel ? serializeChannel(defaultChannel) : null,
      categories,
    } satisfies DriveStatsDto);
  });

  // --- Folder CRUD ---
  app.post('/api/folders', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = CreateFolderSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid folder name' });
    }

    if (parsed.data.parentId) {
      const parent = await prisma.folder.findFirst({
        where: { id: parsed.data.parentId, userId: req.userId, trashedAt: null },
      });
      if (!parent) {
        return reply.code(404).send({ error: 'Parent folder not found' });
      }
    }

    const folder = await prisma.folder.create({
      data: {
        userId: req.userId,
        parentId: parsed.data.parentId ?? null,
        name: parsed.data.name,
      },
      include: {
        _count: { select: { files: true, children: true } },
      },
    });

    return reply.code(201).send({ folder: serializeFolder(folder) });
  });

  app.patch<{ Params: { id: string } }>(
    '/api/folders/:id',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const parsed = UpdateFolderSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid update payload' });
      }

      const existing = await prisma.folder.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!existing) {
        return reply.code(404).send({ error: 'Folder not found' });
      }

      if (parsed.data.parentId !== undefined) {
        const folderMap = await loadUserFolderMap(req.userId);
        if (parsed.data.parentId !== null) {
          const target = folderMap.get(parsed.data.parentId);
          if (!target || target.trashedAt !== null) {
            return reply.code(404).send({ error: 'Destination folder not found' });
          }
        }
        try {
          assertNoFolderCycle(existing.id, parsed.data.parentId, folderMap);
        } catch (err) {
          return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid move' });
        }
      }

      const updated = await prisma.folder.update({
        where: { id: existing.id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.parentId !== undefined ? { parentId: parsed.data.parentId } : {}),
          ...(parsed.data.isStarred !== undefined ? { isStarred: parsed.data.isStarred } : {}),
        },
        include: {
          _count: {
            select: {
              files: { where: { trashedAt: null } },
              children: { where: { trashedAt: null } },
            },
          },
        },
      });

      return reply.send({ folder: serializeFolder(updated) });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/folders/:id/trash',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const folder = await prisma.folder.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!folder) {
        return reply.code(404).send({ error: 'Folder not found' });
      }

      const updated = await prisma.folder.update({
        where: { id: folder.id },
        data: { trashedAt: new Date() },
      });
      return reply.send({ folder: serializeFolder(updated) });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/folders/:id/restore',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const folder = await prisma.folder.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!folder) {
        return reply.code(404).send({ error: 'Folder not found' });
      }

      let parentId = folder.parentId;
      if (parentId) {
        const parent = await prisma.folder.findFirst({
          where: { id: parentId, userId: req.userId, trashedAt: null },
        });
        if (!parent) {
          parentId = null;
        }
      }

      const updated = await prisma.folder.update({
        where: { id: folder.id },
        data: { trashedAt: null, parentId },
      });
      return reply.send({ folder: serializeFolder(updated) });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/folders/:id',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const folder = await prisma.folder.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!folder) {
        return reply.code(404).send({ error: 'Folder not found' });
      }

      const folderMap = await loadUserFolderMap(req.userId);
      const subtreeIds = collectSubtreeFolderIds(folder.id, folderMap);

      const nestedFiles = await prisma.file.findMany({
        where: { userId: req.userId, folderId: { in: subtreeIds } },
        select: {
          id: true,
          storageChannelId: true,
          parts: { select: { telegramMessageId: true } },
        },
      });

      await purgeTelegramMessages(req.userId, nestedFiles);

      await prisma.$transaction(async (tx) => {
        if (nestedFiles.length > 0) {
          await tx.file.deleteMany({
            where: { id: { in: nestedFiles.map((f) => f.id) }, userId: req.userId },
          });
        }
        await tx.folder.delete({ where: { id: folder.id } });
      });

      return reply.send({ ok: true, purgedFiles: nestedFiles.length });
    },
  );

  // --- File CRUD ---
  app.patch<{ Params: { id: string } }>(
    '/api/files/:id',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const parsed = UpdateFileSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid file update' });
      }

      const existing = await prisma.file.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!existing) {
        return reply.code(404).send({ error: 'File not found' });
      }

      if (parsed.data.folderId !== undefined && parsed.data.folderId !== null) {
        const target = await prisma.folder.findFirst({
          where: { id: parsed.data.folderId, userId: req.userId, trashedAt: null },
        });
        if (!target) {
          return reply.code(404).send({ error: 'Destination folder not found' });
        }
      }

      let tagIdsToSet: string[] | undefined;
      if (parsed.data.tagIds !== undefined) {
        const validTags = await prisma.tag.findMany({
          where: { userId: req.userId, id: { in: parsed.data.tagIds } },
          select: { id: true },
        });
        tagIdsToSet = validTags.map((t) => t.id);
      }

      const updated = await prisma.$transaction(async (tx) => {
        if (tagIdsToSet !== undefined) {
          await tx.fileTag.deleteMany({ where: { fileId: existing.id } });
          if (tagIdsToSet.length > 0) {
            await tx.fileTag.createMany({
              data: tagIdsToSet.map((tagId) => ({ fileId: existing.id, tagId })),
            });
          }
        }

        return tx.file.update({
          where: { id: existing.id },
          data: {
            ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
            ...(parsed.data.folderId !== undefined ? { folderId: parsed.data.folderId } : {}),
            ...(parsed.data.isStarred !== undefined ? { isStarred: parsed.data.isStarred } : {}),
          },
          include: {
            parts: { select: { id: true } },
            tags: { include: { tag: true } },
            storageChannel: { select: { title: true } },
          },
        });
      });

      return reply.send({ file: serializeFile(updated) });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/files/:id/trash',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const file = await prisma.file.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!file) {
        return reply.code(404).send({ error: 'File not found' });
      }

      const updated = await prisma.file.update({
        where: { id: file.id },
        data: { trashedAt: new Date() },
        include: {
          parts: { select: { id: true } },
          tags: { include: { tag: true } },
          storageChannel: { select: { title: true } },
        },
      });
      return reply.send({ file: serializeFile(updated) });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/files/:id/restore',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const file = await prisma.file.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!file) {
        return reply.code(404).send({ error: 'File not found' });
      }

      let folderId = file.folderId;
      if (folderId) {
        const folder = await prisma.folder.findFirst({
          where: { id: folderId, userId: req.userId, trashedAt: null },
        });
        if (!folder) folderId = null;
      }

      const updated = await prisma.file.update({
        where: { id: file.id },
        data: { trashedAt: null, folderId },
        include: {
          parts: { select: { id: true } },
          tags: { include: { tag: true } },
          storageChannel: { select: { title: true } },
        },
      });
      return reply.send({ file: serializeFile(updated) });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/files/:id',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const file = await prisma.file.findFirst({
        where: { id: req.params.id, userId: req.userId },
        include: { parts: { select: { telegramMessageId: true } } },
      });
      if (!file) {
        return reply.code(404).send({ error: 'File not found' });
      }

      await purgeTelegramMessages(req.userId, [file]);
      await prisma.file.delete({ where: { id: file.id } });
      return reply.send({ ok: true });
    },
  );

  app.post('/api/drive/trash/empty', { preHandler: [requireAuth] }, async (req, reply) => {
    const folderMap = await loadUserFolderMap(req.userId);
    const trashedFolders = [...folderMap.values()].filter((f) => f.trashedAt !== null);

    const subtreeFolderIds = new Set<string>();
    for (const tf of trashedFolders) {
      for (const id of collectSubtreeFolderIds(tf.id, folderMap)) {
        subtreeFolderIds.add(id);
      }
    }

    const filesToPurge = await prisma.file.findMany({
      where: {
        userId: req.userId,
        OR: [
          { trashedAt: { not: null } },
          ...(subtreeFolderIds.size > 0 ? [{ folderId: { in: [...subtreeFolderIds] } }] : []),
        ],
      },
      select: {
        id: true,
        storageChannelId: true,
        parts: { select: { telegramMessageId: true } },
      },
    });

    await purgeTelegramMessages(req.userId, filesToPurge);

    await prisma.$transaction(async (tx) => {
      if (filesToPurge.length > 0) {
        await tx.file.deleteMany({
          where: { userId: req.userId, id: { in: filesToPurge.map((f) => f.id) } },
        });
      }
      if (trashedFolders.length > 0) {
        await tx.folder.deleteMany({
          where: { userId: req.userId, id: { in: trashedFolders.map((f) => f.id) } },
        });
      }
    });

    return reply.send({
      ok: true,
      purgedFiles: filesToPurge.length,
      purgedFolders: trashedFolders.length,
    });
  });

  // --- Batch actions ---
  app.post('/api/drive/batch/trash', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = BatchActionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid batch request' });
    }
    const now = new Date();
    await prisma.$transaction([
      ...(parsed.data.fileIds.length > 0
        ? [
            prisma.file.updateMany({
              where: { userId: req.userId, id: { in: parsed.data.fileIds } },
              data: { trashedAt: now },
            }),
          ]
        : []),
      ...(parsed.data.folderIds.length > 0
        ? [
            prisma.folder.updateMany({
              where: { userId: req.userId, id: { in: parsed.data.folderIds } },
              data: { trashedAt: now },
            }),
          ]
        : []),
    ]);
    return reply.send({ ok: true });
  });

  app.post('/api/drive/batch/move', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = BatchActionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid batch move request' });
    }
    const targetFolderId = parsed.data.targetFolderId ?? null;
    const folderMap = await loadUserFolderMap(req.userId);

    if (targetFolderId !== null) {
      const target = folderMap.get(targetFolderId);
      if (!target || target.trashedAt !== null) {
        return reply.code(404).send({ error: 'Destination folder not found' });
      }
    }

    for (const fid of parsed.data.folderIds) {
      try {
        assertNoFolderCycle(fid, targetFolderId, folderMap);
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid folder move' });
      }
    }

    await prisma.$transaction([
      ...(parsed.data.fileIds.length > 0
        ? [
            prisma.file.updateMany({
              where: { userId: req.userId, id: { in: parsed.data.fileIds } },
              data: { folderId: targetFolderId },
            }),
          ]
        : []),
      ...(parsed.data.folderIds.length > 0
        ? [
            prisma.folder.updateMany({
              where: { userId: req.userId, id: { in: parsed.data.folderIds } },
              data: { parentId: targetFolderId },
            }),
          ]
        : []),
    ]);

    return reply.send({ ok: true });
  });

  // --- Streaming & Downloads ---
  app.get<{ Params: { id: string } }>(
    '/api/files/:id/stream',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const file = await prisma.file.findFirst({
        where: { id: req.params.id, userId: req.userId },
        include: {
          parts: { orderBy: { partIndex: 'asc' } },
          storageChannel: true,
        },
      });
      if (!file) {
        return reply.code(404).send({ error: 'File not found' });
      }

      return streamFileRange({
        userId: req.userId,
        file,
        rangeHeader: req.headers.range,
        disposition: 'inline',
        req,
        reply,
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/files/:id/download',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const file = await prisma.file.findFirst({
        where: { id: req.params.id, userId: req.userId },
        include: {
          parts: { orderBy: { partIndex: 'asc' } },
          storageChannel: true,
        },
      });
      if (!file) {
        return reply.code(404).send({ error: 'File not found' });
      }

      return streamFileRange({
        userId: req.userId,
        file,
        rangeHeader: req.headers.range,
        disposition: 'attachment',
        req,
        reply,
      });
    },
  );
}
