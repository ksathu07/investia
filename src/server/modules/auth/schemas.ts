import { z } from 'zod';

/**
 * Auth API contracts.
 *
 * These schemas are the security boundary for every auth endpoint. The same
 * schemas are reused by the UI forms, so the client cannot drift from what the
 * server accepts.
 */

/**
 * Email: deliberately permissive on the local part (RFC 5321 allows a lot) but
 * strict on structure, length and domain shape. Over-strict email regexes reject
 * valid addresses; a 320-char cap plus a structural check is the right trade.
 */
export const emailSchema = z
  .string()
  .trim()
  .min(3, 'Email is required')
  .max(320, 'Email must not exceed 320 characters')
  .regex(
    /^[^\s@,;:<>()[\]\\"]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/,
    'Enter a valid email address',
  );

export const passwordSchema = z
  .string()
  .min(1, 'Password is required')
  .max(256, 'Password must not exceed 256 characters');

export const handleSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Handle must be at least 3 characters')
  .max(40, 'Handle must not exceed 40 characters')
  .regex(
    /^[a-z0-9][a-z0-9_-]*$/,
    'Handle may contain lowercase letters, numbers, hyphens and underscores',
  );

export const displayNameSchema = z
  .string()
  .trim()
  .min(2, 'Name must be at least 2 characters')
  .max(120, 'Name must not exceed 120 characters');

/* -------------------------------------------------------------------------- */
/* Request payloads                                                            */
/* -------------------------------------------------------------------------- */

export const registerSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    displayName: displayNameSchema,
    handle: handleSchema,
    /** Which role this person wants. Never includes ADMIN. */
    roles: z
      .array(z.enum(['TALENT', 'INVESTOR', 'MENTOR', 'ORGANIZATION']))
      .min(1, 'Select at least one role')
      .max(2, 'Select at most two roles')
      .default(['TALENT']),
    acceptTerms: z.literal(true, {
      error: 'You must accept the terms to create an account',
    }),
  })
  .strict();

export const loginSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
  })
  .strict();

export const forgotPasswordSchema = z.object({ email: emailSchema }).strict();

export const resetPasswordSchema = z
  .object({
    token: z.string().min(20, 'Reset token is required').max(200),
    password: passwordSchema,
  })
  .strict();

export const verifyEmailSchema = z.object({ token: z.string().min(20).max(200) }).strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/* -------------------------------------------------------------------------- */
/* Responses (shapes the UI and API clients can rely on)                      */
/* -------------------------------------------------------------------------- */

export const sessionUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  displayName: z.string(),
  handle: z.string(),
  status: z.string(),
  emailVerified: z.boolean(),
  roles: z.array(z.string()),
  capabilities: z.array(z.string()),
});

export const authResponseSchema = z.object({
  user: sessionUserSchema,
  csrfToken: z.string(),
});

export type SessionUser = z.infer<typeof sessionUserSchema>;
export type AuthResponse = z.infer<typeof authResponseSchema>;

/**
 * Normalise email for uniqueness and lookup.
 * Lowercase + strip dots in the gmail-style local part would break addressability
 * on other providers, so we only lowercase and trim.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}