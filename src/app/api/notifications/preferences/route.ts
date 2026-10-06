import { defineRoute, handlerFor } from '@/server/http/route';
import { validateJsonBody } from '@/server/http/validate';
import { dataResponse } from '@/server/http/respond';
import { AppError } from '@/server/lib/errors';
import { z } from 'zod';
import {
  ALL_NOTIFICATION_KEYS,
  isNotificationKey,
  listNotificationSpecs,
  specFor,
} from '@/server/modules/notifications/keys';
import { listPreferences, setPreference } from '@/server/modules/notifications/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/notifications/preferences` — every key, its default, and the caller's setting.
 *
 * The whole registry is returned rather than only the keys the user has touched, because
 * a settings screen that shows nothing until somebody opts in cannot show what they are
 * *not* getting. An absent row is reported explicitly as `null` alongside the key's
 * default, so "using the default" is visible rather than inferred.
 */

const noParams = z.object({});

const getRoute = defineRoute(
  { operationId: 'notifications.preferences', auth: true, params: noParams },
  async ({ auth, db, requestId }) => {
    const stored = await listPreferences(db, auth.userId);
    const byKey = new Map(stored.map((row) => [row.key, row]));

    const rows = listNotificationSpecs().map((spec) => {
      const preference = byKey.get(spec.key);
      return {
        key: spec.key,
        label: spec.label,
        // The key's own default, so the client can render "on by default" without a
        // second lookup.
        defaultEmailEnabled: spec.emailDefault,
        immediate: spec.immediate,
        // `null` means "no explicit choice; the default applies".
        emailEnabled: preference?.emailEnabled ?? null,
        inAppEnabled: preference?.inAppEnabled ?? null,
        emailDigest: preference?.emailDigest ?? null,
      };
    });

    return dataResponse(
      { data: rows, meta: { total: rows.length, knownKeys: ALL_NOTIFICATION_KEYS.length } },
      200,
      requestId,
    );
  },
);

export const GET = handlerFor(getRoute);
/**
 * `PUT /api/notifications/preferences` — set one key's preference.
 *
 * One key per call, so a partial failure cannot leave a user with a half-saved settings
 * screen and no idea which half stuck.
 *
 * `key` is validated against the registry rather than trusted: an unknown key would
 * otherwise create a preference row that no notification ever consults, and the user would
 * believe they had turned something off.
 */

const PREFERENCE_BODY = z
  .object({
    key: z.string().trim().min(1).max(64),
    emailEnabled: z.boolean().optional(),
    inAppEnabled: z.boolean().optional(),
    emailDigest: z.enum(['IMMEDIATE', 'DAILY', 'WEEKLY', 'NEVER']).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.emailEnabled !== undefined ||
      value.inAppEnabled !== undefined ||
      value.emailDigest !== undefined,
    { message: 'Set at least one preference' },
  );

const putRoute = defineRoute(
  { operationId: 'notifications.preferences.set', auth: true },
  async ({ auth, db, request, requestId }) => {
    const body = await validateJsonBody(PREFERENCE_BODY, request);

    if (!isNotificationKey(body.key)) {
      throw AppError.validation(`Unknown notification key: ${body.key}`);
    }

    const row = await setPreference(db, auth.userId, body.key, {
      emailEnabled: body.emailEnabled,
      inAppEnabled: body.inAppEnabled,
      emailDigest: body.emailDigest,
    });

    return dataResponse(
      {
        data: {
          key: body.key,
          emailEnabled: row?.emailEnabled ?? specFor(body.key).emailDefault,
          inAppEnabled: row?.inAppEnabled ?? true,
          emailDigest: row?.emailDigest ?? 'IMMEDIATE',
        },
      },
      200,
      requestId,
    );
  },
);

export const PUT = handlerFor(putRoute);