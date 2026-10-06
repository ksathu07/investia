import pino, { type Logger } from 'pino';
import { getEnv } from './env';

/**
 * Structured logging.
 *
 * One JSON line per event with a stable shape so logs are queryable:
 *   { level, time, event, requestId?, userId?, ...fields }
 *
 * Secrets are redacted by `redactPaths` below; never log credentials, tokens,
 * raw document text or AI prompts that contain personal data.
 */

export const LOG_EVENTS = {
  HTTP_REQUEST: 'http.request',
  HTTP_ERROR: 'http.error',
  AUTH_LOGIN: 'auth.login',
  AUTH_LOGOUT: 'auth.logout',
  AUTH_REGISTER: 'auth.register',
  AUTH_FAILURE: 'auth.failure',
  AUTH_SESSION_INVALID: 'auth.session_invalid',
  RBAC_DENIED: 'rbac.denied',
  RATE_LIMIT: 'rate_limit.exceeded',
  DB_ERROR: 'db.error',
  AI_CALL: 'ai.call',
  AI_ERROR: 'ai.error',
  AI_GROUNDING: 'ai.grounding',
  AI_COST: 'ai.cost',
  EVIDENCE_CREATED: 'evidence.created',
  VERIFICATION_DECIDED: 'verification.decided',
  SUPPORT_STATE_CHANGED: 'support.state_changed',
  MODERATION_ACTION: 'moderation.action',
  DOCUMENT_UPLOAD: 'document.upload',
  DOCUMENT_EXTRACTED: 'document.extracted',
  JOB_RUN: 'job.run',
  NOTIFICATION_SENT: 'notification.sent',
  SEED: 'seed',
} as const;

export type LogEvent = (typeof LOG_EVENTS)[keyof typeof LOG_EVENTS];

let cached: Logger | undefined;

function createLogger(): Logger {
  const env = getEnv();
  if (env.LOG_LEVEL === 'silent') {
    // A no-op logger: still returns the same interface so call sites are unchanged.
    return pino({ level: 'silent', enabled: false });
  }
  const isPretty = env.NODE_ENV === 'development' && process.stdout.isTTY === true;

  return pino({
    level: env.LOG_LEVEL,
    base: { service: 'investio', env: env.NODE_ENV },
    redact: {
      paths: [
        'password',
        'passwordHash',
        'token',
        'sessionToken',
        'tokenHash',
        'apiKey',
        'authorization',
        'cookie',
        '*.password',
        '*.apiKey',
        '*.token',
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
      ],
      censor: '[redacted]',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
    ...(isPretty
      ? {
          transport: {
            target: 'pino/file',
            options: { destination: 1 },
          },
          hooks: { logMethod: undefined },
        }
      : {}),
  });
}

export function logger(): Logger {
  cached ??= createLogger();
  return cached;
}

/** Test helper: drop the memoised logger. */
export function resetLoggerForTests(): void {
  cached = undefined;
}

export interface RequestContext {
  requestId?: string | undefined;
  userId?: string | undefined;
  role?: string | undefined;
  route?: string | undefined;
  ip?: string | undefined;
}

/**
 * Logger bound to a request/actor context so every line carries correlation data.
 */
export function contextLogger(context: RequestContext): Logger {
  const base = logger();
  const bindings: Record<string, unknown> = {};
  if (context.requestId) bindings.requestId = context.requestId;
  if (context.userId) bindings.userId = context.userId;
  if (context.role) bindings.role = context.role;
  if (context.route) bindings.route = context.route;
  if (context.ip) bindings.ip = context.ip;
  return Object.keys(bindings).length > 0 ? base.child(bindings) : base;
}
