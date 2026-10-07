/**
 * Notification keys.
 *
 * The `notifications.key` column is text rather than an enum because the product adds
 * event types continuously and a migration per notification type would be pure friction.
 * This file is the substitute: the full set is declared here, so the UI cannot reference
 * a key the platform does not emit, and a typo is a type error rather than a notification
 * that silently never arrives.
 *
 * Every key declares a **default channel and whether email is on by default**. Email is off
 * unless a key is genuinely time-sensitive: a platform that emails people about every
 * activity gets muted, and then the notifications that mattered are the ones that stop
 * arriving.
 */

export const NOTIFICATION_KEYS = {
  // ---- trust ----
  VERIFICATION_REQUEST_RECEIVED: 'verification.request_received',
  VERIFICATION_APPROVED: 'verification.approved',
  VERIFICATION_REJECTED: 'verification.rejected',
  VERIFICATION_INFO_REQUESTED: 'verification.info_requested',
  VERIFICATION_REVOKED: 'verification.revoked',

  // ---- mentorship ----
  MENTOR_REQUEST_RECEIVED: 'mentorship.request_received',
  MENTOR_REQUEST_ACCEPTED: 'mentorship.request_accepted',
  MENTOR_REQUEST_DECLINED: 'mentorship.request_declined',
  MENTOR_SESSION_SCHEDULED: 'mentorship.session_scheduled',

  // ---- support ----
  SUPPORT_CONTRIBUTION_RECEIVED: 'support.contribution_received',
  SUPPORT_MILESTONE_VERIFIED: 'support.milestone_verified',
  SUPPORT_MILESTONE_RELEASED: 'support.milestone_released',
  SUPPORT_DISPUTE_RAISED: 'support.dispute_raised',
  SUPPORT_DISPUTE_RESOLVED: 'support.dispute_resolved',

  // ---- opportunities ----
  OPPORTUNITY_MATCH_FOUND: 'opportunity.match_found',

  // ---- activity ----
  MESSAGE_RECEIVED: 'message.received',
  DOCUMENT_EXTRACTED: 'document.extracted',

  // ---- reports ----
  /**
   * The reporter learns what was decided about their report.
   *
   * There is deliberately **no** `report.received` key: a user must never be told they were
   * reported. The only response that helps is changing behaviour, and if somebody learns the
   * reporting system works, the reports stop describing what actually happened. That is a
   * product decision with a privacy consequence, so it belongs here in the registry where it
   * is visible, rather than in a service that would add it on its own recognisance.
   */
  REPORT_RESOLVED: 'report.resolved',
} as const;

export type NotificationKey = (typeof NOTIFICATION_KEYS)[keyof typeof NOTIFICATION_KEYS];

export const ALL_NOTIFICATION_KEYS: readonly NotificationKey[] =
  Object.values(NOTIFICATION_KEYS);

export function isNotificationKey(value: string): value is NotificationKey {
  return (ALL_NOTIFICATION_KEYS as readonly string[]).includes(value);
}

export type NotificationChannel = 'IN_APP' | 'EMAIL';

export interface NotificationKeySpec {
  key: NotificationKey;
  /** Shown in the user's notification preferences. */
  label: string;
  /** Email is off unless the event is genuinely time-sensitive. */
  emailDefault: boolean;
  /**
   * Time-sensitive keys bypass the digest and go out immediately.
   *
   * "Your verification was revoked" is worth an email now. "You have a new match" is not.
   */
  immediate: boolean;
}

const SPECS: Record<NotificationKey, NotificationKeySpec> = {
  [NOTIFICATION_KEYS.VERIFICATION_REQUEST_RECEIVED]: {
    key: NOTIFICATION_KEYS.VERIFICATION_REQUEST_RECEIVED,
    label: 'A verification request was received',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.VERIFICATION_APPROVED]: {
    key: NOTIFICATION_KEYS.VERIFICATION_APPROVED,
    label: 'A claim of yours was verified',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.VERIFICATION_REJECTED]: {
    key: NOTIFICATION_KEYS.VERIFICATION_REJECTED,
    label: 'A claim of yours was not verified',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.VERIFICATION_INFO_REQUESTED]: {
    key: NOTIFICATION_KEYS.VERIFICATION_INFO_REQUESTED,
    label: 'A reviewer asked for more information',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.VERIFICATION_REVOKED]: {
    key: NOTIFICATION_KEYS.VERIFICATION_REVOKED,
    label: 'A verification was revoked',
    // Revocation changes somebody's trust level, so it gets an email even if the rest
    // of their preferences are quiet.
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.MENTOR_REQUEST_RECEIVED]: {
    key: NOTIFICATION_KEYS.MENTOR_REQUEST_RECEIVED,
    label: 'Somebody asked you to mentor them',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.MENTOR_REQUEST_ACCEPTED]: {
    key: NOTIFICATION_KEYS.MENTOR_REQUEST_ACCEPTED,
    label: 'A mentorship request was accepted',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.MENTOR_REQUEST_DECLINED]: {
    key: NOTIFICATION_KEYS.MENTOR_REQUEST_DECLINED,
    label: 'A mentorship request was declined',
    emailDefault: false,
    immediate: false,
  },
  [NOTIFICATION_KEYS.MENTOR_SESSION_SCHEDULED]: {
    key: NOTIFICATION_KEYS.MENTOR_SESSION_SCHEDULED,
    label: 'A mentorship session is scheduled',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.SUPPORT_CONTRIBUTION_RECEIVED]: {
    key: NOTIFICATION_KEYS.SUPPORT_CONTRIBUTION_RECEIVED,
    label: 'You received support',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.SUPPORT_MILESTONE_VERIFIED]: {
    key: NOTIFICATION_KEYS.SUPPORT_MILESTONE_VERIFIED,
    label: 'A support milestone was verified',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.SUPPORT_MILESTONE_RELEASED]: {
    key: NOTIFICATION_KEYS.SUPPORT_MILESTONE_RELEASED,
    label: 'Funds were released for a support milestone',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.SUPPORT_DISPUTE_RAISED]: {
    key: NOTIFICATION_KEYS.SUPPORT_DISPUTE_RAISED,
    label: 'A support dispute was raised',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.SUPPORT_DISPUTE_RESOLVED]: {
    key: NOTIFICATION_KEYS.SUPPORT_DISPUTE_RESOLVED,
    label: 'A support dispute was resolved',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.OPPORTUNITY_MATCH_FOUND]: {
    key: NOTIFICATION_KEYS.OPPORTUNITY_MATCH_FOUND,
    label: 'An opportunity matches your profile',
    // Explicitly not email-by-default: a matching job is a nudge, not an event, and
    // emailing one turns the product into a spam source.
    emailDefault: false,
    immediate: false,
  },
  [NOTIFICATION_KEYS.MESSAGE_RECEIVED]: {
    key: NOTIFICATION_KEYS.MESSAGE_RECEIVED,
    label: 'You received a message',
    emailDefault: true,
    immediate: true,
  },
  [NOTIFICATION_KEYS.DOCUMENT_EXTRACTED]: {
    key: NOTIFICATION_KEYS.DOCUMENT_EXTRACTED,
    label: 'A document was processed',
    emailDefault: false,
    immediate: false,
  },
  [NOTIFICATION_KEYS.REPORT_RESOLVED]: {
    key: NOTIFICATION_KEYS.REPORT_RESOLVED,
    label: 'A report you filed was reviewed',
    emailDefault: true,
    // Email-off would be tempting here on the argument that moderation is not urgent. It is
    // the opposite: someone who reported harassment and heard nothing is reasonably
    // entitled to conclude the system ignored them, and to stop reporting.
    immediate: true,
  },
};

export function specFor(key: NotificationKey): NotificationKeySpec {
  const spec = SPECS[key];
  // Exhaustive by construction: adding a key without a spec is a type error here.
  if (!spec) throw new Error(`No specification for notification key: ${key}`);
  return spec;
}

export function listNotificationSpecs(): NotificationKeySpec[] {
  return ALL_NOTIFICATION_KEYS.map(specFor);
}

/**
 * Whether a key should be delivered immediately by email.
 *
 * `preferenceOverridden` exists so the caller can pass the user's stored preference; when
 * no row exists the key's own default applies, which is what lets a new notification type
 * ship without a backfill migration.
 */
export function shouldSendEmailNow(
  key: NotificationKey,
  preference?: { emailEnabled: boolean; emailDigest: string },
): boolean {
  const spec = specFor(key);
  const enabled = preference?.emailEnabled ?? spec.emailDefault;
  if (!enabled) return false;
  if (spec.immediate) return true;
  return (preference?.emailDigest ?? 'IMMEDIATE') === 'IMMEDIATE';
}