import type { Db } from '../../db/client';
import { auditLogs } from '../../db/schema/comms';
import { contextLogger, LOG_EVENTS } from '../../lib/logger';

/**
 * Audit logging.
 *
 * Records security-relevant and business-critical actions. Append-only: this
 * module has no update or delete path by design.
 *
 * Metadata rules: never store passwords, tokens, raw document text, or full AI
 * prompts. Field diffs are opt-in and the caller is responsible for excluding
 * sensitive columns (`assertNoSecrets` is a cheap safety net).
 */

export const AUDIT_ACTIONS = {
  // auth
  USER_REGISTERED: 'user.registered',
  USER_LOGIN_SUCCEEDED: 'user.login.succeeded',
  USER_LOGIN_FAILED: 'user.login.failed',
  USER_LOGIN_LOCKED: 'user.login.locked',
  USER_LOGOUT: 'user.logout',
  PASSWORD_CHANGED: 'user.password.changed',
  PASSWORD_RESET_REQUESTED: 'user.password.reset_requested',
  PASSWORD_RESET_COMPLETED: 'user.password.reset_completed',
  EMAIL_VERIFIED: 'user.email.verified',
  SESSIONS_REVOKED: 'user.sessions.revoked',
  // authorization
  ACCESS_DENIED: 'access.denied',
  ROLE_GRANTED: 'roles.granted',
  ROLE_REVOKED: 'roles.revoked',
  // profile & claims
  PROFILE_UPDATED: 'profile.updated',
  SKILL_CLAIM_CREATED: 'skill.claim.created',
  SKILL_CLAIM_UPDATED: 'skill.claim.updated',
  SKILL_PROPOSED: 'skill.proposed',
  PROJECT_CREATED: 'project.created',
  PROJECT_UPDATED: 'project.updated',
  PROJECT_DELETED: 'project.deleted',
  MILESTONE_UPDATED: 'milestone.updated',
  // trust
  EVIDENCE_CREATED: 'evidence.created',
  EVIDENCE_REVOKED: 'evidence.revoked',
  VERIFICATION_SUBMITTED: 'verification.submitted',
  VERIFICATION_DECIDED: 'verification.decided',
  // mentorship
  MENTOR_PROFILE_UPDATED: 'mentor.profile.updated',
  MENTOR_REQUEST_SENT: 'mentor.request.sent',
  MENTOR_REQUEST_ACCEPTED: 'mentor.request.accepted',
  MENTOR_REQUEST_DECLINED: 'mentor.request.declined',
  MENTOR_REQUEST_CANCELLED: 'mentor.request.cancelled',
  MENTOR_SESSION_SCHEDULED: 'mentor.session.scheduled',
  MENTOR_FEEDBACK_RECORDED: 'mentor.feedback.recorded',
  // AI
  AI_TWIN_REBUILT: 'ai_twin.rebuilt',
  POTENTIAL_RECOMPUTED: 'potential.recomputed',
  AI_QUERY_PERFORMED: 'ai.query.performed',
  // opportunities
  OPPUNITY_CREATED: 'opportunity.created',
  OPPORTUNITY_PUBLISHED: 'opportunity.published',
  // support
  SUPPORT_CAMPAIGN_CREATED: 'support.campaign.created',
  SUPPORT_CAMPAIGN_APPROVED: 'support.campaign.approved',
  SUPPORT_CAMPAIGN_REJECTED: 'support.campaign.rejected',
  SUPPORT_CONTRIBUTION_CREATED: 'support.contribution.created',
  SUPPORT_STATE_CHANGED: 'support.state_changed',
  SUPPORT_DISPUTE_RAISED: 'support.dispute.raised',
  SUPPORT_DISPUTE_RESOLVED: 'support.dispute.resolved',
  // documents
  DOCUMENT_UPLOADED: 'document.uploaded',
  DOCUMENT_DELETED: 'document.deleted',
  DOCUMENT_EXTRACTED: 'document.extracted',
  DOCUMENT_EXTRACTION_APPLIED: 'document.extraction.applied',
  // admin
  USER_SUSPENDED: 'admin.user.suspended',
  USER_REINSTATED: 'admin.user.reinstated',
  REPORT_RESOLVED: 'admin.report.resolved',
  REPORT_FILED: 'report.filed',
  // comms
  MESSAGE_SENT: 'message.sent',
  MESSAGE_REMOVED: 'message.removed',
  NOTIFICATION_SENT: 'notification.sent',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

export type AuditOutcome = 'SUCCESS' | 'FAILURE' | 'DENIED';

export interface AuditInput {
  action: AuditAction;
  actorId?: string | undefined;
  actorRole?: string | undefined;
  requestId?: string | undefined;
  targetType?: string | undefined;
  targetId?: string | undefined;
  outcome?: AuditOutcome;
  metadata?: Record<string, unknown> | undefined;
  diff?: Record<string, { from: unknown; to: unknown }> | undefined;
  ip?: string | undefined;
  userAgent?: string | undefined;
}

const FORBIDDEN_METADATA_KEYS = [
  'password',
  'passwordHash',
  'token',
  'tokenHash',
  'apiKey',
  'secret',
  'authorization',
  'cookie',
  'rawText',
  'prompt',
];

const MAX_METADATA_STRING = 2000;

/** Redact anything that looks like a credential before it reaches the log table. */
export function sanitizeAuditPayload(payload: Record<string, unknown> | undefined):
  | Record<string, unknown>
  | undefined {
  if (!payload) return undefined;
  const output: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(payload)) {
    if (FORBIDDEN_METADATA_KEYS.some((forbidden) => key.toLowerCase().includes(forbidden.toLowerCase()))) {
      output[key] = '[redacted]';
      continue;
    }
    if (typeof value === 'string') {
      output[key] = value.length > MAX_METADATA_STRING ? `${value.slice(0, MAX_METADATA_STRING)}…` : value;
      continue;
    }
    output[key] = value;
  }
  return output;
}

/**
 * Write an audit record.
 *
 * Audit failures must never break the request they describe, so errors are
 * swallowed after being logged. A separate structured error line makes the
 * failure visible to operators.
 */
export async function writeAuditLog(db: Db, input: AuditInput): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      requestId: input.requestId ?? null,
      actorId: input.actorId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      outcome: input.outcome ?? 'SUCCESS',
      metadata: sanitizeAuditPayload(input.metadata),
      diff: (input.diff ? sanitizeAuditPayload(input.diff) : null) as
        | Record<string, { from: unknown; to: unknown }>
        | null,
      ip: input.ip?.slice(0, 64) ?? null,
      userAgent: input.userAgent?.slice(0, 500) ?? null,
    });
  } catch (error) {
    contextLogger({ requestId: input.requestId, userId: input.actorId }).error(
      { err: error, event: LOG_EVENTS.HTTP_ERROR, action: input.action },
      'failed to write audit log',
    );
  }
}

/** Request metadata extraction shared by handlers. */
export function auditMetaFrom(request: Request): { ip?: string; userAgent?: string } {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded?.split(',')[0]?.trim() ?? request.headers.get('x-real-ip') ?? undefined;
  const userAgent = request.headers.get('user-agent') ?? undefined;
  return { ip, userAgent };
}

/** Build a field-level diff, skipping unchanged fields. */
export function buildDiff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  const diff: Record<string, { from: unknown; to: unknown }> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    const from = before[key];
    const to = after[key];
    if (JSON.stringify(from) !== JSON.stringify(to)) {
      diff[key] = { from, to };
    }
  }
  return diff;
}