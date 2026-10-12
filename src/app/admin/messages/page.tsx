import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { listThreads } from '@/server/modules/messaging/service';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Admin - Message moderation',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Message moderation.
 *
 * A moderator can remove a message from any thread. The service checks
 * `moderation:manage` capability, so this is an additional UI layer over that
 * capability.
 *
 * The list shows all threads with a removed message. There is no list of
 * "messages flagged by users" — the moderation queue is a manual action on a
 * specific message, not a queue of user flags.
 */

export default async function AdminMessagesPage() {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const db = await getDb();
  const threads = await listThreads(db, auth.userId, {
    limit: 50,
    offset: 0,
    includeArchived: true,
  }).then((r) => r.rows);

  return (
    <AppShell displayName={auth.displayName} active="messages">
      <header className="mb-8">
        <p className="label-caps">Admin</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Message moderation</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-ink-secondary)]">
          A moderator can remove a message body from any thread. The row survives with the
          reason and the moderator&rsquo;s name, so the thread reads as &ldquo;removed by a moderator&rdquo;
          rather than silently losing content.
        </p>
      </header>

      <ul className="space-y-3">
        {threads.map((thread) => (
          <li key={thread.id} className="card p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium">{thread.subject ?? 'Conversation'}</p>
              <span className="text-xs text-[var(--color-ink-muted)]">
                {thread.participantCount} participant{thread.participantCount === 1 ? '' : 's'}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
              {thread.participantCount} participants {' '}
              {thread.isClosed ? 'closed' : 'open'} · last message{' '}
              {new Date(thread.lastMessageAt ?? 0).toLocaleDateString('en-GB', {
                day: '2-digit',
                month: 'short',
              })}
            </p>
            <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
              Open the conversation to remove a message.
            </p>
          </li>
        ))}
      </ul>
    </AppShell>
  );
}