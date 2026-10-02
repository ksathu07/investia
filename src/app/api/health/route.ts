import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { queryOne } from '@/server/db/raw';
import { contextLogger } from '@/server/lib/logger';
import { getEnv } from '@/server/lib/env';
import { resolveRequestId } from '@/server/http/request-id';

/**
 * `GET /api/health`
 *
 * Deliberately hand-written rather than routed through `defineRoute`: a health
 * endpoint must answer even when the standard pipeline (DB, sessions, cookies)
 * is broken, and it must never require authentication.
 *
 * Liveness vs readiness:
 *  - `status: ok`      → process is serving and the database is reachable
 *  - `status: degraded`→ serving, but a dependency is impaired (503)
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface HealthCheck {
  name: string;
  status: 'ok' | 'degraded' | 'failed';
  detail?: string;
  durationMs: number;
}

export async function GET(request: Request): Promise<NextResponse> {
  const requestId = resolveRequestId(request.headers);
  const log = contextLogger({ requestId, route: '/api/health' });
  const startedAt = Date.now();
  const checks: HealthCheck[] = [];

  const env = getEnv();

  // ---- database -----------------------------------------------------------
  const dbStart = Date.now();
  try {
    const { getDb } = await import('@/server/db/client');
    const db = await getDb();
    const row = await queryOne<{ one: number }>(db, sql`select 1 as one`);
    checks.push({
      name: 'database',
      status: row?.one === 1 ? 'ok' : 'degraded',
      durationMs: Date.now() - dbStart,
      ...(row?.one === 1 ? {} : { detail: 'unexpected probe result' }),
    });
  } catch (error) {
    checks.push({
      name: 'database',
      status: 'failed',
      detail: error instanceof Error ? error.message.slice(0, 200) : 'unknown error',
      durationMs: Date.now() - dbStart,
    });
  }

  // ---- AI provider configuration -----------------------------------------
  checks.push({
    name: 'ai_provider',
    status: 'ok',
    durationMs: 0,
    detail: `${env.AI_PROVIDER}${env.AI_PROVIDER === 'heuristic' ? ' (deterministic, offline)' : ' (configured)'}`,
  });

  // ---- storage -------------------------------------------------------------
  const storageStart = Date.now();
  try {
    const { getStorage } = await import('@/server/lib/storage');
    const storage = getStorage();
    await storage.ensureReady();
    checks.push({ name: 'storage', status: 'ok', durationMs: Date.now() - storageStart });
  } catch (error) {
    checks.push({
      name: 'storage',
      status: 'degraded',
      detail: error instanceof Error ? error.message.slice(0, 200) : 'unknown error',
      durationMs: Date.now() - storageStart,
    });
  }

  const degraded = checks.some((check) => check.status !== 'ok');
  const status = checks.some((check) => check.status === 'failed') ? 'failed' : degraded ? 'degraded' : 'ok';

  const body = {
    status,
    service: 'investio',
    version: process.env.npm_package_version ?? '0.1.0',
    environment: env.NODE_ENV,
    driver: env.DB_DRIVER,
    uptimeSeconds: Math.floor(process.uptime()),
    durationMs: Date.now() - startedAt,
    requestId,
    checks,
  };

  if (status !== 'ok') {
    log.warn({ status, checks }, 'health check reported a problem');
  }

  return NextResponse.json(body, {
    status: status === 'ok' ? 200 : 503,
    headers: { 'x-request-id': requestId, 'cache-control': 'no-store' },
  });
}