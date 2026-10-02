import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { rateLimitBuckets } from '../db/schema/comms';
import { getEnv } from '../lib/env';
import { contextLogger, LOG_EVENTS } from '../lib/logger';

/**
 * Rate limiting.
 *
 * Two drivers, one interface:
 *  - `memory`  : single-process, used in dev and tests (no DB round-trip)
 *  - `postgres`: shared buckets, correct across instances, no Redis dependency
 *
 * Budgets are per route class, not global: login attempts, AI calls, uploads and
 * search have very different costs and abuse profiles, so a single global limit
 * would either be too weak (auth) or too punishing (search).
 */

export type RateLimitClass = 'auth' | 'ai' | 'search' | 'upload' | 'mutation' | 'read';

interface Budget {
  max: number;
  windowMinutes: number;
}

function budgetFor(bucket: RateLimitClass): Budget {
  const env = getEnv();
  switch (bucket) {
    case 'auth':
      return { max: env.AUTH_RATE_LIMIT_MAX, windowMinutes: env.RATE_LIMIT_WINDOW_MINUTES };
    case 'ai':
      return { max: env.AI_RATE_LIMIT_MAX, windowMinutes: env.RATE_LIMIT_WINDOW_MINUTES };
    case 'search':
      return { max: env.SEARCH_RATE_LIMIT_MAX, windowMinutes: env.RATE_LIMIT_WINDOW_MINUTES };
    case 'upload':
      return { max: env.UPLOAD_RATE_LIMIT_MAX, windowMinutes: env.RATE_LIMIT_WINDOW_MINUTES };
    case 'mutation':
      return { max: 60, windowMinutes: env.RATE_LIMIT_WINDOW_MINUTES };
    case 'read':
      return { max: 300, windowMinutes: env.RATE_LIMIT_WINDOW_MINUTES };
  }
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: Date;
  retryAfterSeconds: number;
}

/* -------------------------------------------------------------------------- */
/* memory driver                                                              */
/* -------------------------------------------------------------------------- */

interface MemoryBucket {
  count: number;
  resetAt: number;
}

type MemoryStore = Map<string, MemoryBucket>;

type GlobalWithRateLimit = typeof globalThis & { __investioRateLimit?: MemoryStore };
const globalRef = globalThis as GlobalWithRateLimit;

function memoryStore(): MemoryStore {
  globalRef.__investioRateLimit ??= new Map();
  return globalRef.__investioRateLimit;
}

function checkMemory(key: string, budget: Budget, now: number): RateLimitResult {
  const store = memoryStore();
  const existing = store.get(key);

  if (!existing || existing.resetAt <= now) {
    const resetAt = now + budget.windowMinutes * 60_000;
    store.set(key, { count: 1, resetAt });
    return {
      allowed: true,
      limit: budget.max,
      remaining: budget.max - 1,
      resetAt: new Date(resetAt),
      retryAfterSeconds: Math.ceil((resetAt - now) / 1000),
    };
  }

  existing.count += 1;
  const allowed = existing.count <= budget.max;
  return {
    allowed,
    limit: budget.max,
    remaining: Math.max(0, budget.max - existing.count),
    resetAt: new Date(existing.resetAt),
    retryAfterSeconds: Math.ceil((existing.resetAt - now) / 1000),
  };
}

/** Test helper: clear all in-memory buckets. */
export function resetMemoryRateLimits(): void {
  globalRef.__investioRateLimit?.clear();
}

/* -------------------------------------------------------------------------- */
/* postgres driver                                                            */
/* -------------------------------------------------------------------------- */

async function checkPostgres(
  db: Db,
  key: string,
  budget: Budget,
  now: Date,
): Promise<RateLimitResult> {
  const windowStart = new Date(
    Math.floor(now.getTime() / (budget.windowMinutes * 60_000)) * budget.windowMinutes * 60_000,
  );
  const resetAt = new Date(windowStart.getTime() + budget.windowMinutes * 60_000);
  const expiresAt = new Date(resetAt.getTime() + 60_000);

  // Atomic upsert + increment: safe under concurrency without advisory locks.
  const rows = await db.execute(
    sql`
      insert into ${rateLimitBuckets} (key, window_start, count, expires_at)
      values (${key}, ${windowStart}, 1, ${expiresAt})
      on conflict (key, window_start)
      do update set count = ${rateLimitBuckets.count} + 1, updated_at = ${now}
      returning count
    `,
  );

  const array = Array.isArray(rows) ? rows : [];
  const first = (array[0] ?? (rows as { rows?: unknown[] })?.rows?.[0]) as { count?: number } | undefined;
  const count = Number(first?.count ?? 1);

  return {
    allowed: count <= budget.max,
    limit: budget.max,
    remaining: Math.max(0, budget.max - count),
    resetAt,
    retryAfterSeconds: Math.ceil((resetAt.getTime() - now.getTime()) / 1000),
  };
}

/* -------------------------------------------------------------------------- */
/* public API                                                                 */
/* -------------------------------------------------------------------------- */

export function clientIdentifier(request: Request, userId?: string  ): string {
  // Authenticated requests are limited per user; anonymous ones per IP.
  if (userId) return `u:${userId}`;
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';
  return `ip:${ip}`;
}

/**
 * Check (and consume) one unit of quota.
 * Callers must honour `allowed === false` with a 429.
 */
export async function checkRateLimit(
  request: Request,
  bucket: RateLimitClass,
  options: { userId?: string | undefined; scope?: string } = {},
): Promise<RateLimitResult> {
  const budget = budgetFor(bucket);
  const identity = clientIdentifier(request, options.userId);
  const key = `${bucket}:${options.scope ?? 'global'}:${identity}`;
  const now = Date.now();

  const result =
    getEnv().RATE_LIMIT_DRIVER === 'postgres'
      ? await checkPostgres(await import('../db/client').then((m) => m.getDb()), key, budget, new Date(now))
      : checkMemory(key, budget, now);

  if (!result.allowed) {
    contextLogger({ userId: options.userId }).warn(
      { event: LOG_EVENTS.RATE_LIMIT, bucket, limit: budget.max, key },
      'rate limit exceeded',
    );
  }

  return result;
}

export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  return {
    'x-ratelimit-limit': String(result.limit),
    'x-ratelimit-remaining': String(result.remaining),
    'x-ratelimit-reset': String(Math.floor(result.resetAt.getTime() / 1000)),
    ...(result.allowed ? {} : { 'retry-after': String(result.retryAfterSeconds) }),
  };
}

/** Opportunistic cleanup of expired buckets. Cheap enough to call per request. */
export async function pruneRateLimitBuckets(db: Db): Promise<void> {
  try {
    await db.execute(sql`delete from ${rateLimitBuckets} where expires_at < now()`);
  } catch {
    // Non-critical: never fail a request because cleanup failed.
  }
}