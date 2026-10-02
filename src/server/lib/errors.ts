/**
 * Typed application errors.
 *
 * Every failure the API can produce is one of these. The single HTTP error mapper
 * (`src/server/http/error-response.ts`) turns any AppError into a stable wire shape,
 * so clients never receive stack traces or driver messages.
 */

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'UNPROCESSABLE'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'AI_UNAVAILABLE'
  | 'AI_OUTPUT_INVALID'
  | 'AI_GROUNDING_FAILED'
  | 'INTERNAL';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  UNPROCESSABLE: 422,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  AI_UNAVAILABLE: 503,
  AI_OUTPUT_INVALID: 502,
  AI_GROUNDING_FAILED: 502,
  INTERNAL: 500,
};

export interface AppErrorOptions {
  /** Field-level detail, safe to expose (e.g. Zod issues). */
  details?: unknown;
  /** Server-side cause, logged but never serialised to the client. */
  cause?: unknown;
  /** Allow overriding the default status (rarely needed). */
  status?: number;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: unknown;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.code = code;
    this.status = options.status ?? STATUS_BY_CODE[code];
    this.details = options.details;
  }

  static badRequest(message: string, details?: unknown): AppError {
    return new AppError('BAD_REQUEST', message, { details });
  }
  static validation(message = 'Request validation failed', details?: unknown): AppError {
    return new AppError('VALIDATION_FAILED', message, { details });
  }
  static unauthenticated(message = 'Authentication required'): AppError {
    return new AppError('UNAUTHENTICATED', message);
  }
  static forbidden(message = 'You do not have permission to perform this action'): AppError {
    return new AppError('FORBIDDEN', message);
  }
  static notFound(resource = 'Resource'): AppError {
    return new AppError('NOT_FOUND', `${resource} not found`);
  }
  static conflict(message: string, details?: unknown): AppError {
    return new AppError('CONFLICT', message, { details });
  }
  static unprocessable(message: string, details?: unknown): AppError {
    return new AppError('UNPROCESSABLE', message, { details });
  }
  static rateLimited(message = 'Too many requests', details?: unknown): AppError {
    return new AppError('RATE_LIMITED', message, { details });
  }
  static internal(message = 'Internal server error', cause?: unknown): AppError {
    return new AppError('INTERNAL', message, { cause });
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

/**
 * Narrow an unknown error into an AppError without leaking driver internals.
 */
export function toAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  if (error instanceof Error) {
    return new AppError('INTERNAL', 'Internal server error', { cause: error });
  }
  return new AppError('INTERNAL', 'Internal server error', { cause: error });
}