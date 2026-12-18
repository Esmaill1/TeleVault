import { describe, expect, it } from 'vitest';
import { assertNoFolderCycle, buildBreadcrumbs, type FolderNode } from '../src/utils/folder-tree.js';

describe('folder tree helpers', () => {
  const nodes: FolderNode[] = [
    { id: 'rootA', name: 'Work', parentId: null },
    { id: 'childB', name: 'Projects', parentId: 'rootA' },
    { id: 'grandC', name: 'TeleVault', parentId: 'childB' },
    { id: 'otherD', name: 'Personal', parentId: null },
  ];
  const map = new Map(nodes.map((n) => [n.id, n]));

  it('prevents moving a folder into itself or a descendant', () => {
    expect(() => assertNoFolderCycle('rootA', 'rootA', map)).toThrow(/itself/);
    expect(() => assertNoFolderCycle('rootA', 'childB', map)).toThrow(/descendants/);
    expect(() => assertNoFolderCycle('rootA', 'grandC', map)).toThrow(/descendants/);
  });

  it('allows valid moves to root or unrelated folders', () => {
    expect(() => assertNoFolderCycle('grandC', null, map)).not.toThrow();
    expect(() => assertNoFolderCycle('grandC', 'otherD', map)).not.toThrow();
    expect(() => assertNoFolderCycle('childB', 'otherD', map)).not.toThrow();
  });

  it('builds ordered breadcrumbs from root down to active folder', () => {
    expect(buildBreadcrumbs(null, map)).toEqual([]);
    expect(buildBreadcrumbs('grandC', map)).toEqual([
      { id: 'rootA', name: 'Work' },
      { id: 'childB', name: 'Projects' },
      { id: 'grandC', name: 'TeleVault' },
    ]);
  });
});
