import type { ZodType } from 'zod';
import { AppError } from '../lib/errors';

/**
 * Input validation.
 *
 * Nothing enters the system without passing through here. Client-side validation
 * is a UX affordance only; these schemas are the security boundary.
 */

export interface ValidationIssue {
  path: string;
  message: string;
  code: string;
}

function toIssues(error: unknown): ValidationIssue[] {
  if (error && typeof error === 'object' && 'issues' in error) {
    const issues = (error as {
      issues: { path?: unknown[]; message: string; code?: string }[];
    }).issues;
    return issues.map((issue) => ({
      path: (issue.path ?? []).join('.') || '(root)',
      message: issue.message,
      code: issue.code ?? 'invalid',
    }));
  }
  return [{ path: '(root)', message: 'Invalid input', code: 'invalid' }];
}

export function validate<T>(schema: ZodType<T>, value: unknown, what = 'request'): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw AppError.validation(`Invalid ${what}`, toIssues(result.error));
  }
  return result.data;
}

/**
 * Validate a JSON body.
 *
 * `Content-Type` is checked explicitly: a text/plain body containing JSON is a
 * common CSRF/content-type-confusion vector, so we refuse to guess.
 */
export async function validateJsonBody<T>(
  schema: ZodType<T>,
  request: Request,
  options: { maxBytes?: number } = {},
): Promise<T> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
  }

  const raw = await request.text();
  const maxBytes = options.maxBytes ?? 256 * 1024;
  if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
    throw AppError.validation('Request body too large');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.length === 0 ? '{}' : raw);
  } catch {
    throw AppError.badRequest('Request body is not valid JSON');
  }

  return validate(schema, parsed, 'request body');
}

/** Validate query parameters, exposing them as a typed object. */
export function validateQuery<T>(schema: ZodType<T>, request: Request): T {
  const url = new URL(request.url);
  const raw: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    raw[key] = value;
  });
  return validate(schema, raw, 'query parameters');
}

/** Validate route params (`:id` segments). */
export function validateParams<T>(schema: ZodType<T>, params: unknown): T {
  return validate(schema, params ?? {}, 'path parameters');
}

/* -------------------------------------------------------------------------- */
/* Coercion helpers used by list endpoints                                    */
/* -------------------------------------------------------------------------- */

export function parsePositiveInt(value: string | null, fallback: number, max = 100): number {
  if (value === null) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}