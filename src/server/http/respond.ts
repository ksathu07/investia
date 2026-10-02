import { NextResponse } from 'next/server';
import { toAppError, type AppError, type ErrorCode } from '../lib/errors';
import { contextLogger, LOG_EVENTS } from '../lib/logger';
import { REQUEST_ID_HEADER } from './request-id';

/**
 * The single place where an error becomes an HTTP response.
 *
 * Guarantees:
 *  - The wire shape is stable: `{ error: { code, message, details?, requestId } }`.
 *  - Stack traces, SQL and driver messages NEVER reach the client.
 *  - Every failure is logged with the request id, so support can correlate.
 */

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
    requestId: string;
  };
}

export function errorResponse(
  error: AppError,
  requestId: string,
  log: ReturnType<typeof contextLogger> = contextLogger({ requestId }),
): NextResponse<ApiErrorBody> {
  const status = error.status;
  const isServerError = status >= 500;

  if (isServerError) {
    log.error(
      { err: error, event: LOG_EVENTS.HTTP_ERROR, code: error.code, cause: error.cause },
      error.message,
    );
  } else {
    log.warn({ event: LOG_EVENTS.HTTP_ERROR, code: error.code, status }, error.message);
  }

  return NextResponse.json<ApiErrorBody>(
    {
      error: {
        code: error.code,
        // 5xx messages are deliberately generic: internal detail is for logs only.
        message: isServerError ? 'Internal server error' : error.message,
        ...(isServerError ? {} : { details: error.details }),
        requestId,
      },
    },
    {
      status,
      headers: {
        [REQUEST_ID_HEADER]: requestId,
        // Errors are per-request; never cache them.
        'cache-control': 'no-store',
      },
    },
  );
}

export function toErrorResponse(
  unknownError: unknown,
  requestId: string,
  log?: ReturnType<typeof contextLogger>,
): NextResponse<ApiErrorBody> {
  return errorResponse(toAppError(unknownError), requestId, log);
}

/* -------------------------------------------------------------------------- */
/* Success shapes                                                             */
/* -------------------------------------------------------------------------- */

export interface PageMeta {
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface ListResponse<T> {
  data: T[];
  meta: PageMeta;
}

export function listResponse<T>(
  data: T[],
  meta: PageMeta,
  requestId?: string,
): NextResponse<ListResponse<T>> {
  return NextResponse.json<ListResponse<T>>(
    { data, meta },
    { headers: requestId ? { [REQUEST_ID_HEADER]: requestId } : undefined },
  );
}

export function dataResponse<T>(data: T, status = 200, requestId?: string): NextResponse<T> {
  return NextResponse.json<T>(data, {
    status,
    headers: requestId ? { [REQUEST_ID_HEADER]: requestId } : undefined,
  });
}

export function createdResponse<T>(data: T, status = 201, requestId?: string): NextResponse<T> {
  return dataResponse(data, status, requestId);
}

export function noContentResponse(requestId?: string): NextResponse<null> {
  return new NextResponse<null>(null, {
    status: 204,
    headers: requestId ? { [REQUEST_ID_HEADER]: requestId } : undefined,
  });
}

export function okResponse<T extends Record<string, unknown>>(
  data: T,
  requestId?: string,
): NextResponse<T> {
  return dataResponse(data, 200, requestId);
}

export function buildPageMeta(total: number, page: number, pageSize: number): PageMeta {
  return { total, page, pageSize, pageCount: pageSize > 0 ? Math.ceil(total / pageSize) : 0 };
}