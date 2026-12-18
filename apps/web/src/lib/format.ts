import type { FileCategory } from '@televault/shared';

export function formatBytes(bytesInput: string | number | bigint): string {
  const bytes = typeof bytesInput === 'bigint' ? Number(bytesInput) : Number(bytesInput);
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  const formatted = val >= 100 || exp === 0 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2);
  return `${formatted} ${units[exp]}`;
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 B/s';
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function formatDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);

  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;

  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}

export const CATEGORY_META: Record<
  FileCategory,
  { label: string; color: string; bgClass: string; textClass: string; barColor: string }
> = {
  IMAGE: {
    label: 'Images',
    color: '#ec4899',
    bgClass: 'bg-pink-500/10',
    textClass: 'text-pink-600 dark:text-pink-400',
    barColor: 'bg-pink-500',
  },
  VIDEO: {
    label: 'Videos',
    color: '#8b5cf6',
    bgClass: 'bg-violet-500/10',
    textClass: 'text-violet-600 dark:text-violet-400',
    barColor: 'bg-violet-500',
  },
  AUDIO: {
    label: 'Audio',
    color: '#f59e0b',
    bgClass: 'bg-amber-500/10',
    textClass: 'text-amber-600 dark:text-amber-400',
    barColor: 'bg-amber-500',
  },
  DOCUMENT: {
    label: 'Documents',
    color: '#2563eb',
    bgClass: 'bg-blue-500/10',
    textClass: 'text-blue-600 dark:text-blue-400',
    barColor: 'bg-blue-500',
  },
  ARCHIVE: {
    label: 'Archives',
    color: '#10b981',
    bgClass: 'bg-emerald-500/10',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    barColor: 'bg-emerald-500',
  },
  CODE: {
    label: 'Code & Text',
    color: '#06b6d4',
    bgClass: 'bg-cyan-500/10',
    textClass: 'text-cyan-600 dark:text-cyan-400',
    barColor: 'bg-cyan-500',
  },
  OTHER: {
    label: 'Other',
    color: '#6b7280',
    bgClass: 'bg-zinc-500/10',
    textClass: 'text-zinc-600 dark:text-zinc-400',
    barColor: 'bg-zinc-500',
  },
};
