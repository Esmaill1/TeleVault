import type { BreadcrumbItem } from '@televault/shared';

export interface FolderNode {
  id: string;
  name: string;
  parentId: string | null;
}

/**
 * Verifies moving `folderId` under `targetParentId` will not create a cycle.
 * Throws an Error with message explaining the cycle if invalid.
 */
export function assertNoFolderCycle(
  folderId: string,
  targetParentId: string | null,
  foldersById: Map<string, FolderNode>,
): void {
  if (targetParentId === null) {
    return;
  }
  if (targetParentId === folderId) {
    throw new Error('A folder cannot be moved into itself');
  }

  let cursor: string | null = targetParentId;
  const visited = new Set<string>();

  while (cursor !== null) {
    if (cursor === folderId) {
      throw new Error('A folder cannot be moved into one of its descendants');
    }
    if (visited.has(cursor)) {
      throw new Error('Detected cycle in existing folder hierarchy');
    }
    visited.add(cursor);
    const parentNode = foldersById.get(cursor);
    cursor = parentNode ? parentNode.parentId : null;
  }
}

export function buildBreadcrumbs(
  folderId: string | null,
  foldersById: Map<string, FolderNode>,
): BreadcrumbItem[] {
  const trail: BreadcrumbItem[] = [];
  let cursor = folderId;
  const seen = new Set<string>();

  while (cursor !== null) {
    if (seen.has(cursor)) break;
    seen.add(cursor);
    const node = foldersById.get(cursor);
    if (!node) break;
    trail.push({ id: node.id, name: node.name });
    cursor = node.parentId;
  }

  trail.reverse();
  return trail;
}
