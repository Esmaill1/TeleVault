function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc00:') ||
    host.startsWith('fd')
  ) {
    return true;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function parseColabWorkerLink(
  rawLink: string,
  allowLocalHttp = false,
): { url: string; secret: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawLink.trim());
  } catch {
    throw new Error('Invalid Colab worker link format');
  }

  if (parsed.protocol !== 'https:' && !(allowLocalHttp && parsed.protocol === 'http:')) {
    throw new Error('Worker link must use HTTPS (e.g. https://xxxx.trycloudflare.com#secret=...)');
  }

  if (!allowLocalHttp && isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Private or localhost worker URLs are not allowed in production');
  }

  let secret = '';
  if (parsed.hash && parsed.hash.length > 1) {
    const hashParams = new URLSearchParams(parsed.hash.slice(1));
    secret = hashParams.get('secret') ?? '';
  }
  if (!secret) {
    secret = parsed.searchParams.get('secret') ?? '';
  }

  secret = secret.trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(secret)) {
    throw new Error('Worker link is missing a valid #secret=... token');
  }

  const baseUrl = `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
  return { url: baseUrl, secret };
}
