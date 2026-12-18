import dotenv from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

// Load root .env if present (useful in monorepo dev)
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const emptyToUndefined = (val: unknown) =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
  API_PORT: z.coerce.number().int().positive().default(4000),
  API_HOST: z.string().default('0.0.0.0'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  DATABASE_URL: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  TELEGRAM_API_ID: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
  TELEGRAM_API_HASH: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  MASTER_ENCRYPTION_KEY: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, 'MASTER_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)')
      .optional(),
  ),
  JWT_SECRET: z.preprocess(emptyToUndefined, z.string().min(16).optional()),
  UPLOAD_TEMP_DIR: z.string().default('./.uploads-tmp'),
  MAX_TELEGRAM_PART_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .max(2_147_483_648)
    .default(2_093_796_556), // ~1.95 GiB
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  COOKIE_SAME_SITE: z.preprocess(emptyToUndefined, z.enum(['lax', 'none', 'strict']).optional()),
  GOOGLE_CLIENT_ID: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  GOOGLE_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  GOOGLE_REDIRECT_URI: z.preprocess(emptyToUndefined, z.string().url().optional()),
  API_PUBLIC_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  cachedEnv = {
    ...parsed.data,
    API_PORT: parsed.data.PORT ?? parsed.data.API_PORT,
  };
  return cachedEnv;
}

export function getCookieSameSite(env = getEnv()): 'lax' | 'none' | 'strict' {
  return env.COOKIE_SAME_SITE ?? (env.COOKIE_SECURE ? 'none' : 'lax');
}

export function getGoogleOAuthConfig(env = getEnv()): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
} | null {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return null;
  }
  return {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri:
      env.GOOGLE_REDIRECT_URI ?? `http://localhost:${env.API_PORT}/api/integrations/google/callback`,
  };
}

export function requireTelegramCreds(env = getEnv()): { apiId: number; apiHash: string } {
  if (!env.TELEGRAM_API_ID || !env.TELEGRAM_API_HASH) {
    throw new Error(
      'TELEGRAM_API_ID and TELEGRAM_API_HASH must be configured in .env (from https://my.telegram.org).',
    );
  }
  return { apiId: env.TELEGRAM_API_ID, apiHash: env.TELEGRAM_API_HASH };
}

export function requireMasterKey(env = getEnv()): string {
  if (!env.MASTER_ENCRYPTION_KEY) {
    throw new Error('MASTER_ENCRYPTION_KEY (64-char hex) must be configured in .env.');
  }
  return env.MASTER_ENCRYPTION_KEY;
}

export function requireJwtSecret(env = getEnv()): string {
  if (!env.JWT_SECRET) {
    throw new Error('JWT_SECRET (>= 16 chars) must be configured in .env.');
  }
  return env.JWT_SECRET;
}
