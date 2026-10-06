/**
 * Capabilities: the authorization contract.
 *
 * Why capabilities instead of role checks scattered through routes:
 *  - A route asks "may this actor DO X?", never "is this actor a MENTOR?".
 *  - Roles live in the database, so adding a role later (RECRUITER, ALUMNI,
 *    GOVERNMENT) is a data change plus a seed mapping — no route edits, no
 *    risk of missing an `if (role === ...)` somewhere.
 *  - Ownership rules compose cleanly: capability + resource owner.
 *
 * Wildcard `*` is reserved for the superuser role and is checked explicitly.
 */

export const CAPABILITIES = [
  // profile (self)
  'profile:read:self',
  'profile:write:self',
  'profile:read:any',
  'profile:read:verified',

  // skills
  'skills:read',
  'skills:propose',
  'skills:write:self',

  // projects
  'projects:read',
  'projects:create',
  'projects:write:own',
  'projects:write:any',
  'projects:review',

  // learning & growth
  'learning:write:self',
  'learning:read:self',
  'goals:write:self',

  // documents
  'documents:upload',
  'documents:read:own',
  'documents:read:any',
  'documents:review',

  // AI twin / potential
  'ai-twin:read:self',
  'ai-twin:rebuild:self',
  'potential:read:self',
  'potential:read:any',
  'potential:recompute:self',
  'ai:query',

  // discovery
  'talent:discover',
  'opportunities:read',
  'search:use',

  // mentorship
  'mentorship:request',
  'mentor:manage:own',
  'mentor:respond',
  'mentor-session:manage:own',
  'mentor-feedback:create',

  // opportunities
  'opportunities:create',
  'opportunities:manage:own',
  'opportunities:manage:any',

  // organizations
  'org:read',
  'org:manage:own',
  'org:analytics:read',

  // support / capital
  'support:read',
  'support:create',
  'support:contribute',
  'support:manage:own',
  'support:resolve',
  /**
   * Decides whether a campaign asking for money becomes visible.
   *
   * Deliberately granted to **no default role**, like `support:resolve`. Approving a
   * campaign is authority over other people's money and over copy the platform then presents
   * as its own compliance posture, so it belongs to whoever this deployment trusts with
   * that — not to a role that exists for a different reason. Granting it is a deliberate
   * act recorded in `role_capabilities`, not a default that can be widened later by
   * accident.
   */
  'support:review',

  // communication
  'messages:use',
  'notifications:read',

  // verification
  'verification:read',
  'verification:submit',
  'verification:review:own-org',
  'verification:review',

  // admin
  'users:read',
  'users:manage',
  'users:suspend',
  'moderation:manage',
  'reports:manage',
  'audit:read',
  'analytics:read',
  'system:health',
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export const ALL_CAPABILITIES: readonly Capability[] = CAPABILITIES;

export function isCapability(value: string): value is Capability {
  return (CAPABILITIES as readonly string[]).includes(value);
}

/** Role codes. Data-driven, but the names are referenced in code and seeds. */
export const ROLE_CODES = ['TALENT', 'INVESTOR', 'MENTOR', 'ORGANIZATION', 'ADMIN'] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export function isRoleCode(value: string): value is RoleCode {
  return (ROLE_CODES as readonly string[]).includes(value);
}

/**
 * Default role→capability mapping used by the seeder.
 *
 * ADMIN is deliberately NOT listed here: it is expressed as `isSuperuser`, so the
 * wildcard cannot be accidentally granted to another role.
 */
export const DEFAULT_ROLE_CAPABILITIES: Record<Exclude<RoleCode, 'ADMIN'>, readonly Capability[]> = {
  TALENT: [
    'profile:read:self',
    'profile:write:self',
    'skills:read',
    'skills:write:self',
    'skills:propose',
    'projects:read',
    'projects:create',
    'projects:write:own',
    'learning:read:self',
    'learning:write:self',
    'goals:write:self',
    'documents:upload',
    'documents:read:own',
    'ai-twin:read:self',
    'ai-twin:rebuild:self',
    'potential:read:self',
    'potential:recompute:self',
    'ai:query',
    'search:use',
    'talent:discover',
    'opportunities:read',
    'mentorship:request',
    'messages:use',
    'notifications:read',
    'verification:read',
    'verification:submit',
    'support:read',
    'support:create',
  ],
  INVESTOR: [
    'profile:read:self',
    'profile:write:self',
    'skills:read',
    'projects:read',
    'search:use',
    'talent:discover',
    'opportunities:read',
    'profile:read:verified',
    'verification:read',
    'support:read',
    'support:contribute',
    'messages:use',
    'notifications:read',
    'ai:query',
  ],
  MENTOR: [
    'profile:read:self',
    'profile:write:self',
    'skills:read',
    'skills:write:self',
    'projects:read',
    'projects:review',
    'search:use',
    'mentor:manage:own',
    'mentor:respond',
    'mentor-session:manage:own',
    'mentor-feedback:create',
    'opportunities:read',
    'opportunities:create',
    'opportunities:manage:own',
    'verification:read',
    'verification:review',
    'verification:submit',
    'documents:upload',
    'documents:read:own',
    'ai:query',
    'messages:use',
    'notifications:read',
    'support:read',
    'profile:read:any',
  ],
  ORGANIZATION: [
    'profile:read:self',
    'profile:write:self',
    'skills:read',
    'projects:read',
    'projects:review',
    'search:use',
    'org:read',
    'org:manage:own',
    'org:analytics:read',
    'opportunities:read',
    'opportunities:create',
    'opportunities:manage:own',
    'opportunities:manage:any',
    'talent:discover',
    'verification:read',
    'verification:review:own-org',
    'documents:upload',
    'documents:read:own',
    'ai:query',
    'messages:use',
    'notifications:read',
    'support:read',
    'support:create',
  ],
};

/** Human-readable labels for the role picker in the UI. */
export const ROLE_LABELS: Record<RoleCode, string> = {
  TALENT: 'Talent',
  INVESTOR: 'Investor',
  MENTOR: 'Mentor',
  ORGANIZATION: 'Organization',
  ADMIN: 'Administrator',
};