'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { TelegramDialogChannelDto } from '@televault/shared';
import {
  Bot,
  CheckCircle2,
  FolderPlus,
  HardDrive,
  Loader2,
  Radio,
  Sparkles,
} from 'lucide-react';
import { api } from '@/lib/api';

export default function OnboardingPage() {
  const router = useRouter();
  const [step, setStep] = useState<'CHANNEL' | 'BOT'>('CHANNEL');
  const [loading, setLoading] = useState(true);
  const [channelTitle, setChannelTitle] = useState('TeleVault Storage');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<TelegramDialogChannelDto[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [botToken, setBotToken] = useState('');
  const [botAddedName, setBotAddedName] = useState<string | null>(null);

  useEffect(() => {
    api
      .getMe()
      .then(({ user }) => {
        if (user.hasStorageChannel) {
          router.replace('/drive');
        } else {
          setLoading(false);
        }
      })
      .catch(() => {
        router.replace('/login');
      });
  }, [router]);

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createChannel(channelTitle);
      setStep('BOT');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create storage channel');
    } finally {
      setBusy(false);
    }
  };

  const handleDiscover = async () => {
    setDiscovering(true);
    setError(null);
    try {
      const res = await api.listChannels(true);
      setDiscovered(res.discovered ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch Telegram channels');
    } finally {
      setDiscovering(false);
    }
  };

  const handleSelectChannel = async (ch: TelegramDialogChannelDto) => {
    setBusy(true);
    setError(null);
    try {
      await api.selectChannel({
        telegramChannelId: ch.telegramChannelId,
        accessHash: ch.accessHash,
        title: ch.title,
        setAsDefault: true,
      });
      setStep('BOT');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not link channel');
    } finally {
      setBusy(false);
    }
  };

  const handleAddBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!botToken.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.addBot(botToken.trim());
      setBotAddedName(res.bot.username);
      setBotToken('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add bot worker');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)]">
        <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] p-6">
      <div className="w-full max-w-xl space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">Set up your TeleVault</h1>
              <p className="text-xs text-[var(--text-secondary)]">
                Step {step === 'CHANNEL' ? '1 of 2' : '2 of 2'} · Storage Backend
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 shadow-sm">
          {step === 'CHANNEL' ? (
            <div className="space-y-6">
              <div>
                <h2 className="text-lg font-semibold">Choose your private storage channel</h2>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  TeleVault stores your encrypted/raw file chunks as messages inside a private
                  Telegram channel only you control.
                </p>
              </div>

              <form onSubmit={handleCreateChannel} className="space-y-3 rounded-xl border border-blue-600/20 bg-blue-600/5 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-blue-700 dark:text-blue-300">
                  <Sparkles className="h-4 w-4" />
                  Recommended: Create a fresh private channel
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={channelTitle}
                    onChange={(e) => setChannelTitle(e.target.value)}
                    placeholder="TeleVault Storage"
                    className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm outline-none focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderPlus className="h-4 w-4" />}
                    Create
                  </button>
                </div>
              </form>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    Or link an existing channel you own
                  </span>
                  <button
                    type="button"
                    onClick={handleDiscover}
                    disabled={discovering}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:underline"
                  >
                    {discovering && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Load my Telegram channels
                  </button>
                </div>

                {discovered.length > 0 && (
                  <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                    {discovered.map((ch) => (
                      <button
                        key={ch.telegramChannelId}
                        type="button"
                        disabled={busy}
                        onClick={() => handleSelectChannel(ch)}
                        className="flex w-full items-center justify-between rounded-xl border border-[var(--border-subtle)] px-3.5 py-2.5 text-left transition hover:border-blue-600 hover:bg-[var(--bg-subtle)]"
                      >
                        <div className="flex items-center gap-3">
                          <Radio className="h-4 w-4 text-blue-600" />
                          <div>
                            <p className="text-sm font-medium">{ch.title}</p>
                            <p className="text-xs text-[var(--text-muted)]">
                              ID: {ch.telegramChannelId} {ch.isCreator ? '· Owner' : '· Admin'}
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-semibold text-blue-600">Use channel</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {error && <p className="text-xs font-medium text-red-600">{error}</p>}
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex items-start gap-3">
                <div className="rounded-xl bg-emerald-500/10 p-2.5 text-emerald-600">
                  <Bot className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold">Boost speed with a Bot Worker (optional)</h2>
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">
                    Adding a bot from <span className="font-mono text-xs">@BotFather</span> offloads
                    upload & streaming requests from your personal Telegram rate limit. You can add
                    more later in Settings.
                  </p>
                </div>
              </div>

              {botAddedName && (
                <div className="flex items-center gap-2 rounded-xl bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    Added <strong>@{botAddedName}</strong> and promoted it as admin in your channel!
                  </span>
                </div>
              )}

              <form onSubmit={handleAddBot} className="space-y-3">
                <input
                  type="text"
                  value={botToken}
                  onChange={(e) => setBotToken(e.target.value)}
                  placeholder="123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ"
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 font-mono text-sm outline-none focus:border-blue-600"
                />
                {error && <p className="text-xs font-medium text-red-600">{error}</p>}
                <div className="flex items-center justify-between gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={busy || !botToken.trim()}
                    className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-strong)] px-4 py-2.5 text-sm font-semibold hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                  >
                    {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                    Verify & Promote Bot
                  </button>
                  <button
                    type="button"
                    onClick={() => router.replace('/drive')}
                    className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
                  >
                    {botAddedName ? 'Open My Drive' : 'Skip for now →'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
