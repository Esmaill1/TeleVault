'use client';

import type { FileCategory } from '@televault/shared';
import {
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileQuestion,
  FileText,
  FileVideo,
} from 'lucide-react';
import { CATEGORY_META } from '@/lib/format';

export function FileIcon({
  category,
  className = 'h-5 w-5',
  withContainer = false,
}: {
  category: FileCategory;
  className?: string;
  withContainer?: boolean;
}) {
  const meta = CATEGORY_META[category] ?? CATEGORY_META.OTHER;

  const icon = (() => {
    switch (category) {
      case 'IMAGE':
        return <FileImage className={className} />;
      case 'VIDEO':
        return <FileVideo className={className} />;
      case 'AUDIO':
        return <FileAudio className={className} />;
      case 'DOCUMENT':
        return <FileText className={className} />;
      case 'ARCHIVE':
        return <FileArchive className={className} />;
      case 'CODE':
        return <FileCode2 className={className} />;
      default:
        return <FileQuestion className={className} />;
    }
  })();

  if (!withContainer) {
    return <span className={meta.textClass}>{icon}</span>;
  }

  return (
    <span
      className={`inline-flex items-center justify-center rounded-xl p-2.5 ${meta.bgClass} ${meta.textClass}`}
    >
      {icon}
    </span>
  );
}
