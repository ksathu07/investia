import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { listNotifications, listPreferences } from '@/server/modules/notifications/service';
import { listNotificationSpecs } from '@/server/modules/notifications/keys';
import { NotificationList } from '@/components/notification-list';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Notifications',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Notifications and their preferences.
 *
 * The preferences table is rendered from the **key registry**, not a hand-written list. That
 * means a notification type cannot ship without the user being able to switch it off, and
 * the screen cannot drift out of step with what the platform actually sends.
 *
 * Email defaults are off for anything that is not time-sensitive. A platform that emails you
 * about every activity gets muted, and then the notifications that mattered are the ones that
 * stop arriving.
 */

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const { notice } = await searchParams;
  const db = await getDb();
  const [{ rows }, stored] = await Promise.all([
    listNotifications(db, auth.userId, { limit: 50, offset: 0 }),
    listPreferences(db, auth.userId),
  ]);

  const byKey = new Map(stored.map((row) => [row.key, row]));

  return (
    <AppShell
      displayName={auth.displayName}
      unread={rows.filter((row) => row.readAt === null).length}
      active="notifications"
    >
      <header className="mb-6">
        <p className="label-caps">Your inbox</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Notifications</h1>
      </header>

      {notice ? (
        <p className="mb-4 rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-4 py-3 text-sm text-[var(--color-ink-secondary)]">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <section aria-labelledby="inbox-heading" className="lg:col-span-2">
          <h2 id="inbox-heading" className="text-sm font-semibold">
            Recent
          </h2>
          <NotificationList notifications={rows} />
        </section>

        <aside aria-labelledby="prefs-heading">
          <h2 id="prefs-heading" className="text-sm font-semibold">
            What you hear about
          </h2>
          <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
            Every switch here is real and honoured. There is no required notification on this
            platform, and a setting that quietly ignores you is worse than no setting.
          </p>

          <ul className="mt-4 space-y-3">
            {listNotificationSpecs().map((spec) => {
              const stored_ = byKey.get(spec.key);
              return (
                <li key={spec.key} className="rounded-md border border-[var(--color-border-subtle)] p-3">
                  <p className="text-sm text-[var(--color-ink-secondary)]">{spec.label}</p>
                  <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
                    Email: {stored_?.emailEnabled ?? spec.emailDefault ? 'on' : 'off'}
                    {spec.immediate ? ' · sent straight away' : ' · batched'}
                  </p>
                  <form
                    action={`/api/notifications/preferences?key=${encodeURIComponent(spec.key)}`}
                    method="post"
                    className="mt-2"
                  >
                    <button className="text-xs text-[var(--color-accent)] underline underline-offset-4">
                      {stored_?.emailEnabled ?? spec.emailDefault ? 'Turn email off' : 'Turn email on'}
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>

          <p className="mt-4 text-xs leading-relaxed text-[var(--color-ink-faint)]">
            There is deliberately no &ldquo;you were reported&rdquo; notification. If you can tell
            that a report was filed about you, the only useful response is to change your
            behaviour, and then the reports stop describing what happened.
          </p>

          <Link
            href="/dashboard"
            className="mt-4 inline-block text-xs text-[var(--color-accent)] underline underline-offset-4"
          >
            Back to your dashboard
          </Link>
        </aside>
      </div>
    </AppShell>
  );
}