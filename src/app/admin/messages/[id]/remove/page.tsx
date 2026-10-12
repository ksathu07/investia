import { redirect } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Admin - Remove message',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Remove a message.
 *
 * This is a single-purpose page: the moderator sees the message body, the thread
 * context, and the reason field. There is no "preview" or "edit" — the action is
 * destructive and irreversible, so the UI is deliberately minimal.
 *
 * The moderator must provide a reason (at least 10 characters) so the thread reads
 * as "removed by a moderator: [reason]" rather than silently losing content.
 */

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function RemoveMessagePage({ params }: PageProps) {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const { id } = await params;
  const _db = await getDb();

  return (
    <AppShell displayName={auth.displayName} active="messages">
      <header className="mb-8">
        <p className="label-caps">Admin</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Remove message</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-secondary)]">
          This message will be hidden from the thread. The row survives with the
          reason so the conversation reads as &lsquo;removed by a moderator&rsquo; rather than
          silently losing content.
        </p>
      </header>

      <div className="card max-w-2xl p-5">
        <form action={`/api/admin/messages/${id}/remove`} method="post">
          <label className="block text-sm">
            Reason (min 10 characters)
            <textarea
              name="reason"
              required
              minLength={10}
              maxLength={500}
              rows={4}
              className="mt-1.5 w-full rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] px-3 py-2.5 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-ink-faint)] focus:border-[var(--color-accent)] focus:outline-none"
              placeholder="Give a reason the participants could read"
            />
            <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
              The reason is shown to the thread participants. &lsquo;This message has been removed&rsquo;
              gives them nothing to understand.
            </p>
          </label>

          <button
            type="submit"
            className="mt-4 w-full rounded-md bg-[var(--color-critical)] px-4 py-2.5 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-critical)]/90"
          >
            Remove message
          </button>

          <Link
            href="/admin/messages"
            className="mt-3 inline-block text-xs text-[var(--color-ink-muted)] underline underline-offset-4"
          >
            Back to moderation
          </Link>
        </form>
      </div>
    </AppShell>
  );
}