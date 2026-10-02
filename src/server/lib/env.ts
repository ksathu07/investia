import { z } from 'zod';

/**
 * Environment contract.
 *
 * Every server module imports `env` from here instead of touching `process.env`,
 * so configuration is typed, validated exactly once, and impossible to read
 * from client code (the `server-only` boundary is enforced by convention + lint).
 *
 * Rules:
 *  - Nothing secret is ever prefixed with NEXT_PUBLIC_.
 *  - Production refuses to boot with weak or missing secrets.
 *  - There is no silent fallback for a missing production credential.
 */

const booleanish = z
  .string()
  .transform((v) => v.trim().toLowerCase())
  .pipe(z.enum(['true', 'false', '1', '0', 'yes', 'no']))
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const csv = z
  .string()
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const optionalString = z
  .string()
  .transform((v) => v.trim())
  .transform((v) => (v.length === 0 ? undefined : v))
  .optional();

/** Refuse trivially weak secrets in production. */
const strongSecret = z.string().min(32, 'must be at least 32 characters');

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_URL: z.string().url().default('http://localhost:3000'),
    // `silent` is a real, supported level (used by tests to keep output clean).
    LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'silent']).default('info'),
    CORS_ORIGINS: csv.default(['http://localhost:3000']),

    DB_DRIVER: z.enum(['pglite', 'pg']).default('pglite'),
    DATABASE_URL: optionalString,
    DIRECT_URL: optionalString,
    PGLITE_DATA_DIR: z.string().default('.data/pglite'),

    AUTH_SECRET: optionalString,
    AUTH_PEPPER: optionalString,
    SESSION_COOKIE_NAME: z.string().default('investio_session'),
    SESSION_IDLE_MINUTES: z.coerce.number().int().positive().default(10_080),
    SESSION_ABSOLUTE_DAYS: z.coerce.number().int().positive().default(30),
    PASSWORD_MIN_LENGTH: z.coerce.number().int().min(8).max(128).default(12),
    LOGIN_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
    LOGIN_LOCKOUT_MINUTES: z.coerce.number().int().positive().default(15),

    AI_PROVIDER: z.enum(['heuristic', 'deepseek', 'nemotron', 'openai']).default('heuristic'),
    AI_API_KEY: optionalString,
    AI_BASE_URL: optionalString,
    AI_MODEL: optionalString,
    AI_TASK_MODEL_JSON: optionalString,
    AI_TIMEOUT_MS: z.coerce.number().int().positive().default(45_000),
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(2048),
    AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
    AI_HOURLY_COST_LIMIT_USD: z.coerce.number().nonnegative().default(5),

    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('.data/storage'),
    STORAGE_URL: optionalString,
    STORAGE_KEY: optionalString,
    STORAGE_SECRET: optionalString,
    STORAGE_BUCKET: z.string().default('investio'),
    STORAGE_REGION: optionalString,

    MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(10_485_760),
    ALLOWED_UPLOAD_MIME: csv.default([
      'application/pdf',
      'text/plain',
      'image/png',
      'image/jpeg',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]),

    RATE_LIMIT_DRIVER: z.enum(['memory', 'postgres']).default('memory'),
    RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(1),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
    AI_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    SEARCH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
    UPLOAD_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),

    MAIL_DRIVER: z.enum(['console', 'smtp']).default('console'),
    MAIL_FROM: z.string().default('no-reply@investio.local'),
    SMTP_HOST: optionalString,
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: optionalString,
    SMTP_PASSWORD: optionalString,
    APP_BASE_URL: z.string().url().default('http://localhost:3000'),

    ALLOW_DEMO_SEED: booleanish.default(false),
  })
  .superRefine((value, ctx) => {
    const isProd = value.NODE_ENV === 'production';

    if (value.DB_DRIVER === 'pg' && !value.DATABASE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL is required when DB_DRIVER=pg',
      });
    }
    if (isProd && value.DB_DRIVER !== 'pg') {
      ctx.addIssue({
        code: 'custom',
        path: ['DB_DRIVER'],
        message: 'Production must use DB_DRIVER=pg (embedded Postgres is development-only)',
      });
    }
    if (isProd) {
      for (const key of ['AUTH_SECRET', 'AUTH_PEPPER'] as const) {
        const result = strongSecret.safeParse(value[key]);
        if (!result.success) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required in production and must be ${result.error.issues[0]?.message ?? 'a strong random string'}`,
          });
        }
      }
    }
    if (value.AI_PROVIDER !== 'heuristic' && !value.AI_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['AI_API_KEY'],
        message: `AI_API_KEY is required when AI_PROVIDER=${value.AI_PROVIDER}`,
      });
    }
    if (value.STORAGE_DRIVER === 's3' && (!value.STORAGE_URL || !value.STORAGE_KEY || !value.STORAGE_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_URL'],
        message: 'STORAGE_URL, STORAGE_KEY and STORAGE_SECRET are required when STORAGE_DRIVER=s3',
      });
    }
    if (value.MAIL_DRIVER === 'smtp' && !value.SMTP_HOST) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_HOST'],
        message: 'SMTP_HOST is required when MAIL_DRIVER=smtp',
      });
    }
    if (isProd && value.ALLOW_DEMO_SEED) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOW_DEMO_SEED'],
        message: 'ALLOW_DEMO_SEED must never be enabled in production',
      });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

function loadEnv(): Env {
  const raw: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) raw[key] = value;
  }

  const parsed = EnvSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return parsed.data;
}

let cached: Env | undefined;

/** Lazily validated, memoised environment. Never evaluated at import time in tests. */
export function getEnv(): Env {
  cached ??= loadEnv();
  return cached;
}

/** Test helper: force a re-read of `process.env`. */
export function resetEnvForTests(): void {
  cached = undefined;
}

export const isProduction = (): boolean => getEnv().NODE_ENV === 'production';
export const isTest = (): boolean => getEnv().NODE_ENV === 'test';

/**
 * Per-task AI model overrides, e.g.
 * `{ reasoning: { provider: 'deepseek', model: 'deepseek-chat' } }`
 */
export type AiTaskOverride = { provider?: string; model?: string; baseUrl?: string };

export function aiTaskOverrides(): Record<string, AiTaskOverride> {
  const raw = getEnv().AI_TASK_MODEL_JSON;
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    return parsed as Record<string, AiTaskOverride>;
  } catch {
    return {};
  }
}