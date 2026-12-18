'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { HardDrive } from 'lucide-react';
import { api } from '@/lib/api';

export default function HomeRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    let active = true;
    api
      .getMe()
      .then(({ user }) => {
        if (!active) return;
        if (!user.hasStorageChannel) {
          router.replace('/onboarding');
        } else {
          router.replace('/drive');
        }
      })
      .catch(() => {
        if (!active) return;
        router.replace('/login');
      });
    return () => {
      active = false;
    };
  }, [router]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[var(--bg-canvas)]">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-600/20">
        <HardDrive className="h-6 w-6 animate-pulse" />
      </div>
      <p className="text-sm font-medium text-[var(--text-secondary)]">Loading TeleVault...</p>
    </main>
  );
}
