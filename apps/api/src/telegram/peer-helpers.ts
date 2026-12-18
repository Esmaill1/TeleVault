import { Long, tl } from '@mtcute/node';

export function buildInputPeerChannel(
  telegramChannelId: bigint | string | number,
  accessHash: string,
): tl.RawInputPeerChannel {
  return {
    _: 'inputPeerChannel',
    channelId: Number(telegramChannelId),
    accessHash: Long.fromString(accessHash),
  };
}

export function buildInputChannel(
  telegramChannelId: bigint | string | number,
  accessHash: string,
): tl.RawInputChannel {
  return {
    _: 'inputChannel',
    channelId: Number(telegramChannelId),
    accessHash: Long.fromString(accessHash),
  };
}

export function getFloodWaitSeconds(err: unknown): number | null {
  if (tl.RpcError.is(err, 'FLOOD_WAIT_%d')) {
    return err.seconds;
  }
  if (tl.RpcError.is(err, 'FLOOD_PREMIUM_WAIT_%d')) {
    return err.seconds;
  }
  return null;
}

export function isFileReferenceExpired(err: unknown): boolean {
  if (!tl.RpcError.is(err)) return false;
  return (
    err.text.startsWith('FILE_REFERENCE') ||
    err.text === 'FILEREF_UPGRADE_NEEDED'
  );
}

export function isSessionPasswordNeeded(err: unknown): boolean {
  return tl.RpcError.is(err, 'SESSION_PASSWORD_NEEDED');
}

export function formatTelegramError(err: unknown): string {
  if (tl.RpcError.is(err)) {
    return `${err.text} (${err.code})`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}
