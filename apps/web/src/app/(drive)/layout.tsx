import type { ReactNode } from 'react';
import { DriveProvider } from '@/components/drive/DriveContext';
import { DriveShell } from '@/components/drive/DriveShell';

export default function DriveLayout({ children }: { children: ReactNode }) {
  return (
    <DriveProvider>
      <DriveShell>{children}</DriveShell>
    </DriveProvider>
  );
}
