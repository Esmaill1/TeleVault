'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowRight,
  HardDrive,
  KeyRound,
  Loader2,
  Phone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { api } from '@/lib/api';
import type { UserDto } from '@televault/shared';

type LoginTab = 'qr' | 'phone';

export default function LoginPage() {
  const router = useRouter();
  const [tab, setTab] = useState<LoginTab>('qr');

  // QR State
  const [qrLoginId, setQrLoginId] = useState<string | null>(null);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [qrStatus, setQrStatus] = useState<string>('IDLE');
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);

  // Phone State
  const [phone, setPhone] = useState('');
  const [phoneLoginId, setPhoneLoginId] = useState<string | null>(null);
  const [phoneStep, setPhoneStep] = useState<'PHONE' | 'CODE' | '2FA'>('PHONE');
  const [otpCode, setOtpCode] = useState('');
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  // Shared 2FA password field
  const [twoFactorPassword, setTwoFactorPassword] = useState('');
  const [twoFactorBusy, setTwoFactorBusy] = useState(false);
  const [twoFactorError, setTwoFactorError] = useState<string | null>(null);

  const handleSuccess = useCallback(
    (user: UserDto) => {
      if (!user.hasStorageChannel) {
        router.replace('/onboarding');
      } else {
        router.replace('/drive');
      }
    },
    [router],
  );

  // Check if already logged in
  useEffect(() => {
    api
      .getMe()
      .then(({ user }) => handleSuccess(user))
      .catch(() => {});
  }, [handleSuccess]);

  const startQrFlow = useCallback(async () => {
    setQrLoading(true);
    setQrError(null);
    setTwoFactorError(null);
    setTwoFactorPassword('');
    try {
      const res = await api.startQrLogin();
      setQrLoginId(res.loginId);
      setQrUrl(res.qrUrl);
      setQrStatus('WAITING');
    } catch (err) {
      setQrError(err instanceof Error ? err.message : 'Could not start QR login');
      setQrStatus('ERROR');
    } finally {
      setQrLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'qr' && !qrLoginId && !qrLoading && qrStatus === 'IDLE') {
      void startQrFlow();
    }
  }, [tab, qrLoginId, qrLoading, qrStatus, startQrFlow]);

  useEffect(() => {
    if (tab !== 'qr' || !qrLoginId) return;
    if (
      qrStatus === 'AUTHENTICATED' ||
      qrStatus === 'EXPIRED' ||
      qrStatus === 'ERROR' ||
      qrStatus === 'PASSWORD_REQUIRED'
    ) {
      return;
    }

    const timer = setInterval(async () => {
      try {
        const res = await api.pollQrStatus(qrLoginId);
        if (res.qrUrl) setQrUrl(res.qrUrl);
        setQrStatus(res.status);
        if (res.status === 'AUTHENTICATED' && res.user) {
          clearInterval(timer);
          handleSuccess(res.user);
        } else if (res.status === 'ERROR' || res.status === 'EXPIRED') {
          setQrError(res.error || 'QR login expired');
        }
      } catch (err) {
        setQrError(err instanceof Error ? err.message : 'Polling failed');
        setQrStatus('ERROR');
      }
    }, 1800);

    return () => clearInterval(timer);
  }, [tab, qrLoginId, qrStatus, handleSuccess]);

  const submitQr2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qrLoginId || !twoFactorPassword) return;
    setTwoFactorBusy(true);
    setTwoFactorError(null);
    try {
      const res = await api.verify2FA(qrLoginId, twoFactorPassword);
      handleSuccess(res.user);
    } catch (err) {
      setTwoFactorError(err instanceof Error ? err.message : 'Invalid 2FA password');
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneBusy(true);
    setPhoneError(null);
    try {
      const res = await api.sendPhoneCode(phone);
      if (res.status === 'AUTHENTICATED' && res.user) {
        handleSuccess(res.user);
        return;
      }
      if (res.loginId) {
        setPhoneLoginId(res.loginId);
        setPhoneStep('CODE');
      }
    } catch (err) {
      setPhoneError(err instanceof Error ? err.message : 'Failed to send Telegram code');
    } finally {
      setPhoneBusy(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneLoginId) return;
    setPhoneBusy(true);
    setPhoneError(null);
    try {
      const res = await api.verifyPhoneCode(phoneLoginId, otpCode);
      if (res.status === 'PASSWORD_REQUIRED') {
        setPhoneStep('2FA');
      } else if (res.user) {
        handleSuccess(res.user);
      }
    } catch (err) {
      setPhoneError(err instanceof Error ? err.message : 'Invalid verification code');
    } finally {
      setPhoneBusy(false);
    }
  };

  const handlePhone2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneLoginId || !twoFactorPassword) return;
    setTwoFactorBusy(true);
    setTwoFactorError(null);
    try {
      const res = await api.verify2FA(phoneLoginId, twoFactorPassword);
      handleSuccess(res.user);
    } catch (err) {
      setTwoFactorError(err instanceof Error ? err.message : 'Invalid 2FA password');
    } finally {
      setTwoFactorBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Left Brand Panel */}
      <div className="hidden w-[44%] flex-col justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] p-12 lg:flex">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
            <HardDrive className="h-5 w-5" />
          </div>
          <div>
            <span className="text-lg font-bold tracking-tight">TeleVault</span>
            <span className="ml-2 rounded-full bg-blue-600/10 px-2 py-0.5 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
              Drive
            </span>
          </div>
        </div>

        <div className="space-y-6 max-w-md">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)]">
            <Sparkles className="h-3.5 w-3.5 text-blue-600" />
            Unlimited Cloud Drive backed by your Telegram
          </div>
          <h1 className="text-4xl font-bold tracking-tight leading-[1.15]">
            Your files, organized like a drive. Stored natively in Telegram.
          </h1>
          <p className="text-base leading-relaxed text-[var(--text-secondary)]">
            Sign in with your Telegram account, connect a private storage channel, and get instant
            folders, fast search, seekable video streaming, and password-protected share links.
          </p>

          <div className="grid gap-3 pt-2">
            {[
              'Direct MTProto transfers up to 2 GB per part (auto-split above 2 GB)',
              'Optional BotFather worker pool for faster parallel streaming',
              'Sessions encrypted with AES-256-GCM; files live in your private channel',
            ].map((item) => (
              <div key={item} className="flex items-start gap-2.5 text-sm text-[var(--text-secondary)]">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <span>{item}</span>
              </div>
            ))}
          </div>
        </div>

        <p className="text-xs text-[var(--text-muted)]">
          Independent platform powered by Telegram MTProto. Keep independent backups of critical files.
        </p>
      </div>

      {/* Right Login Card */}
      <div className="flex flex-1 flex-col items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-6">
          <div className="flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white">
              <HardDrive className="h-5 w-5" />
            </div>
            <span className="text-xl font-bold tracking-tight">TeleVault</span>
          </div>

          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 shadow-sm">
            <div className="mb-6">
              <h2 className="text-xl font-semibold tracking-tight">Sign in with Telegram</h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Connect your Telegram account to access or create your storage channel.
              </p>
            </div>

            {/* Method Toggle */}
            <div className="mb-6 grid grid-cols-2 rounded-xl bg-[var(--bg-subtle)] p-1">
              <button
                type="button"
                onClick={() => setTab('qr')}
                className={`flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition ${
                  tab === 'qr'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <QrCode className="h-4 w-4" />
                QR Code
              </button>
              <button
                type="button"
                onClick={() => setTab('phone')}
                className={`flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition ${
                  tab === 'phone'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Phone className="h-4 w-4" />
                Phone Number
              </button>
            </div>

            {tab === 'qr' ? (
              qrStatus === 'PASSWORD_REQUIRED' ? (
                <form onSubmit={submitQr2FA} className="space-y-4">
                  <div className="rounded-xl bg-blue-500/10 p-3 text-sm text-blue-700 dark:text-blue-300">
                    QR code confirmed! Enter your Telegram Two-Step Verification password to unlock.
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                      2FA Cloud Password
                    </label>
                    <div className="relative">
                      <KeyRound className="absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
                      <input
                        type="password"
                        required
                        autoFocus
                        value={twoFactorPassword}
                        onChange={(e) => setTwoFactorPassword(e.target.value)}
                        placeholder="Enter Telegram 2FA password"
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>
                  {twoFactorError && (
                    <p className="text-xs font-medium text-red-600">{twoFactorError}</p>
                  )}
                  <button
                    type="submit"
                    disabled={twoFactorBusy}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
                  >
                    {twoFactorBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                    Unlock & Continue
                  </button>
                </form>
              ) : (
                <div className="flex flex-col items-center text-center">
                  <div className="relative flex h-56 w-56 items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-white p-4 shadow-xs">
                    {qrLoading ? (
                      <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
                    ) : qrUrl && qrStatus !== 'ERROR' && qrStatus !== 'EXPIRED' ? (
                      <QRCodeSVG value={qrUrl} size={192} level="M" />
                    ) : (
                      <div className="space-y-3 px-2">
                        <p className="text-xs text-red-600">{qrError || 'QR expired'}</p>
                        <button
                          type="button"
                          onClick={startQrFlow}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Regenerate QR
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 space-y-1.5 text-xs text-[var(--text-secondary)]">
                    <p className="font-medium text-[var(--text-primary)]">
                      {qrStatus === 'SCANNED'
                        ? 'QR Scanned! Confirming login...'
                        : 'Open Telegram on your phone'}
                    </p>
                    <p>Go to Settings → Devices → Link Desktop Device and point at this QR.</p>
                  </div>

                  <button
                    type="button"
                    onClick={startQrFlow}
                    disabled={qrLoading}
                    className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Refresh QR code
                  </button>
                </div>
              )
            ) : phoneStep === 'PHONE' ? (
              <form onSubmit={handleSendCode} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                    Phone Number (International format)
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+1 555 019 2834"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-600"
                  />
                </div>
                {phoneError && <p className="text-xs font-medium text-red-600">{phoneError}</p>}
                <button
                  type="submit"
                  disabled={phoneBusy}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
                >
                  {phoneBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      Send Verification Code
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </form>
            ) : phoneStep === 'CODE' ? (
              <form onSubmit={handleVerifyCode} className="space-y-4">
                <div className="rounded-xl bg-[var(--bg-subtle)] p-3 text-xs text-[var(--text-secondary)]">
                  We sent a login code to your Telegram app for <span className="font-semibold text-[var(--text-primary)]">{phone}</span>.
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                    Confirmation Code
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="12345"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 font-mono text-sm tracking-widest outline-none focus:border-blue-600"
                  />
                </div>
                {phoneError && <p className="text-xs font-medium text-red-600">{phoneError}</p>}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPhoneStep('PHONE');
                      setPhoneError(null);
                    }}
                    className="rounded-xl border border-[var(--border-subtle)] px-4 py-2.5 text-sm font-medium hover:bg-[var(--bg-subtle)]"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={phoneBusy}
                    className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
                  >
                    {phoneBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                    Verify Code
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handlePhone2FA} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                    Two-Step Verification Password
                  </label>
                  <input
                    type="password"
                    required
                    autoFocus
                    value={twoFactorPassword}
                    onChange={(e) => setTwoFactorPassword(e.target.value)}
                    placeholder="Enter Telegram 2FA password"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-600"
                  />
                </div>
                {twoFactorError && (
                  <p className="text-xs font-medium text-red-600">{twoFactorError}</p>
                )}
                <button
                  type="submit"
                  disabled={twoFactorBusy}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
                >
                  {twoFactorBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                  Sign In
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
