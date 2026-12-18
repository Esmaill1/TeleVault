'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  BotWorkerDto,
  ChannelDto,
  TelegramDialogChannelDto,
} from '@televault/shared';
import {
  Bot,
  CheckCircle2,
  Clock,
  FolderPlus,
  Loader2,
  Plus,
  Radio,
  Trash2,
} from 'lucide-react';
import { api } from '@/lib/api';
import { formatDateShort } from '@/lib/format';
import { useDrive } from '@/components/drive/DriveContext';

export default function SettingsPage() {
  const { refreshStats, refreshUser } = useDrive();

  const [channels, setChannels] = useState<ChannelDto[]>([]);
  const [discovered, setDiscovered] = useState<TelegramDialogChannelDto[]>([]);
  const [bots, setBots] = useState<BotWorkerDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);

  const [newChannelTitle, setNewChannelTitle] = useState('');
  const [channelBusy, setChannelBusy] = useState(false);
  const [channelError, setChannelError] = useState<string | null>(null);

  const [botToken, setBotToken] = useState('');
  const [botBusy, setBotBusy] = useState(false);
  const [botError, setBotError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [chRes, botRes] = await Promise.all([api.listChannels(false), api.listBots()]);
      setChannels(chRes.channels);
      setBots(botRes.bots);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChannelTitle.trim()) return;
    setChannelBusy(true);
    setChannelError(null);
    try {
      await api.createChannel(newChannelTitle.trim());
      setNewChannelTitle('');
      await Promise.all([loadAll(), refreshStats(), refreshUser()]);
    } catch (err) {
      setChannelError(err instanceof Error ? err.message : 'Failed to create channel');
    } finally {
      setChannelBusy(false);
    }
  };

  const handleDiscoverChannels = async () => {
    setDiscovering(true);
    setChannelError(null);
    try {
      const res = await api.listChannels(true);
      setDiscovered(res.discovered ?? []);
    } catch (err) {
      setChannelError(err instanceof Error ? err.message : 'Could not fetch dialogs');
    } finally {
      setDiscovering(false);
    }
  };

  const handleSetDefault = async (id: string) => {
    await api.setDefaultChannel(id);
    await Promise.all([loadAll(), refreshStats(), refreshUser()]);
  };

  const handleAddBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!botToken.trim()) return;
    setBotBusy(true);
    setBotError(null);
    try {
      await api.addBot(botToken.trim());
      setBotToken('');
      await Promise.all([loadAll(), refreshStats()]);
    } catch (err) {
      setBotError(err instanceof Error ? err.message : 'Failed to add bot worker');
    } finally {
      setBotBusy(false);
    }
  };

  const handleRemoveBot = async (id: string) => {
    await api.deleteBot(id);
    await Promise.all([loadAll(), refreshStats()]);
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Storage Channels &amp; Bot Workers</h1>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Manage the Telegram channels storing your files and attach helper bots to parallelize
          transfers.
        </p>
      </div>

      {/* Storage Channels */}
      <section className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Storage Channels</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              New uploads go to your active default channel. Existing files stay linked to their
              original channel.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleDiscoverChannels()}
            disabled={discovering}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
          >
            {discovering && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Import Existing Channel
          </button>
        </div>

        <div className="space-y-2">
          {channels.map((ch) => (
            <div
              key={ch.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <Radio className="h-4 w-4 text-blue-600" />
                <div>
                  <p className="text-sm font-semibold">{ch.title}</p>
                  <p className="font-mono text-[11px] text-[var(--text-muted)]">
                    Channel ID: {ch.telegramChannelId}
                  </p>
                </div>
              </div>
              {ch.isDefault ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Default
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSetDefault(ch.id)}
                  className="rounded-lg border border-[var(--border-subtle)] px-3 py-1 text-xs font-medium hover:bg-[var(--bg-subtle)]"
                >
                  Set Default
                </button>
              )}
            </div>
          ))}
        </div>

        {discovered.filter((d) => !d.alreadyLinked).length > 0 && (
          <div className="space-y-2 rounded-xl bg-[var(--bg-subtle)] p-4">
            <p className="text-xs font-semibold">Available Telegram Channels</p>
            <div className="max-h-48 space-y-1.5 overflow-y-auto">
              {discovered
                .filter((d) => !d.alreadyLinked)
                .map((d) => (
                  <div
                    key={d.telegramChannelId}
                    className="flex items-center justify-between rounded-lg bg-[var(--bg-surface)] px-3 py-2 text-xs"
                  >
                    <span>
                      <strong>{d.title}</strong> ({d.telegramChannelId})
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.selectChannel({
                          telegramChannelId: d.telegramChannelId,
                          accessHash: d.accessHash,
                          title: d.title,
                          setAsDefault: true,
                        });
                        setDiscovered([]);
                        await Promise.all([loadAll(), refreshStats()]);
                      }}
                      className="font-semibold text-blue-600 hover:underline"
                    >
                      Link &amp; Use
                    </button>
                  </div>
                ))}
            </div>
          </div>
        )}

        <form onSubmit={handleCreateChannel} className="flex gap-2 pt-2">
          <input
            type="text"
            value={newChannelTitle}
            onChange={(e) => setNewChannelTitle(e.target.value)}
            placeholder="New private channel title (e.g. Media Vault)"
            className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs outline-none focus:border-blue-600"
          />
          <button
            type="submit"
            disabled={channelBusy || !newChannelTitle.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {channelBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderPlus className="h-3.5 w-3.5" />}
            Create Channel
          </button>
        </form>
        {channelError && <p className="text-xs font-medium text-red-600">{channelError}</p>}
      </section>

      {/* Bot Worker Pool */}
      <section className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
        <div>
          <h2 className="text-base font-semibold">Bot Worker Pool</h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Create bots with <span className="font-mono">@BotFather</span> (/newbot) and paste
            their tokens below. TeleVault automatically promotes each bot to admin on your storage
            channel(s) and balances uploads &amp; video streams across them.
          </p>
        </div>

        {bots.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-6 text-center text-xs text-[var(--text-muted)]">
            No bot workers added yet. Transfers currently use your main Telegram MTProto session.
          </div>
        ) : (
          <div className="space-y-2">
            {bots.map((bot) => {
              const floodUntil = bot.floodWaitUntil ? new Date(bot.floodWaitUntil) : null;
              const isFlooded = Boolean(floodUntil && floodUntil.getTime() > Date.now());
              return (
                <div
                  key={bot.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="rounded-lg bg-blue-600/10 p-2 text-blue-600">
                      <Bot className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold">@{bot.username}</p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Linked to {bot.channelCount} channel{bot.channelCount !== 1 ? 's' : ''}
                        {bot.lastUsedAt ? ` · Last used ${formatDateShort(bot.lastUsedAt)}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {isFlooded ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-600">
                        <Clock className="h-3 w-3" />
                        Cooldown
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        Active
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRemoveBot(bot.id)}
                      className="rounded-lg p-1.5 text-red-600 hover:bg-red-500/10"
                      title="Remove bot"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <form onSubmit={handleAddBot} className="flex gap-2 pt-2">
          <input
            type="text"
            value={botToken}
            onChange={(e) => setBotToken(e.target.value)}
            placeholder="Paste BotFather token (e.g. 123456789:ABCdef...)"
            className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 font-mono text-xs outline-none focus:border-blue-600"
          />
          <button
            type="submit"
            disabled={botBusy || !botToken.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {botBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Add Bot
          </button>
        </form>
        {botError && <p className="text-xs font-medium text-red-600">{botError}</p>}
      </section>
    </div>
  );
}
