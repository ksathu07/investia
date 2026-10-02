import { randomUUID } from 'node:crypto';

/**
 * Correlation ids.
 *
 * A request id is generated (or trusted, when supplied by an upstream proxy we
 * control) and threaded through: response header, structured logs, error payloads
 * and the `audit_logs.request_id` column. This is what makes a user-reported
 * error traceable without shipping logs to the client.
 */

const SAFE_ID = /^[A-Za-z0-9_-]{8,64}$/;

export const REQUEST_ID_HEADER = 'x-request-id';

export function newRequestId(): string {
  return randomUUID();
}

/**
 * Reuse an inbound request id only if it looks sane, so a hostile client cannot
 * inject newlines/log payloads or unbounded strings into our logs.
 */
export function resolveRequestId(headers: Headers): string {
  const inbound = headers.get(REQUEST_ID_HEADER);
  if (inbound && SAFE_ID.test(inbound)) return inbound;
  return newRequestId();
}