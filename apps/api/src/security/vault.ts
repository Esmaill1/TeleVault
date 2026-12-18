import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';

const ENVELOPE_VERSION = 'v1';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

function parseHexKey(hexKey: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(hexKey)) {
    throw new Error('Encryption key must be a 64-character hex string (32 bytes)');
  }
  return Buffer.from(hexKey, 'hex');
}

export function encryptSecret(plaintext: string, hexKey: string): string {
  const key = parseHexKey(hexKey);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${ENVELOPE_VERSION}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string, hexKey: string): string {
  const key = parseHexKey(hexKey);
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error('Unsupported or malformed encrypted secret format');
  }

  const iv = Buffer.from(parts[1], 'hex');
  const authTag = Buffer.from(parts[2], 'hex');
  const ciphertext = Buffer.from(parts[3], 'hex');

  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
    throw new Error('Malformed IV or authentication tag');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export async function signAuthJwt(userId: string, secret: string): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({ sub: userId, scope: 'session' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('30d')
    .sign(key);
}

export async function verifyAuthJwt(token: string, secret: string): Promise<{ userId: string }> {
  const key = new TextEncoder().encode(secret);
  const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] });
  if (typeof payload.sub !== 'string' || payload.scope !== 'session') {
    throw new Error('Invalid session token');
  }
  return { userId: payload.sub };
}

export async function signShareUnlockJwt(shareToken: string, secret: string): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({ sub: shareToken, scope: 'share_unlock' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('2h')
    .sign(key);
}

export async function verifyShareUnlockJwt(
  jwt: string,
  expectedShareToken: string,
  secret: string,
): Promise<boolean> {
  try {
    const key = new TextEncoder().encode(secret);
    const { payload } = await jwtVerify(jwt, key, { algorithms: ['HS256'] });
    return payload.scope === 'share_unlock' && payload.sub === expectedShareToken;
  } catch {
    return false;
  }
}

export async function signGoogleOAuthState(
  data: { userId: string; returnTo: string },
  secret: string,
): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({ sub: data.userId, returnTo: data.returnTo, scope: 'google_oauth' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(key);
}

export async function verifyGoogleOAuthState(
  token: string,
  secret: string,
): Promise<{ userId: string; returnTo: string }> {
  const key = new TextEncoder().encode(secret);
  const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] });
  if (
    payload.scope !== 'google_oauth' ||
    typeof payload.sub !== 'string' ||
    typeof payload.returnTo !== 'string'
  ) {
    throw new Error('Invalid Google OAuth state');
  }
  return { userId: payload.sub, returnTo: payload.returnTo };
}

export async function signWorkerCallbackJwt(
  data: { jobId: string; userId: string },
  secret: string,
): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({ sub: data.userId, jobId: data.jobId, scope: 'worker_callback' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('12h')
    .sign(key);
}

export async function verifyWorkerCallbackJwt(
  token: string,
  secret: string,
): Promise<{ jobId: string; userId: string }> {
  const key = new TextEncoder().encode(secret);
  const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] });
  if (
    payload.scope !== 'worker_callback' ||
    typeof payload.sub !== 'string' ||
    typeof payload.jobId !== 'string'
  ) {
    throw new Error('Invalid worker callback token');
  }
  return { userId: payload.sub, jobId: payload.jobId };
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function generateShareToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function sha256String(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}
