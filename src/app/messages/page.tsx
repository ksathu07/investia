import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { listThreads } from '@/server/modules/messaging/service';
import { unreadCount } from '@/server/modules/notifications/service';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Messages',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * The conversation list.
 *
 * Nothing here is a preview of somebody else's message. A list showing "you: that sounds
 * good" next to a stranger's name is a preview of a conversation the reader is not part of,
 * and this platform has spent eleven phases deciding that a thread is a closed circle.
 */
export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ thread?: string }>;
}) {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const { thread } = await searchParams;
  if (thread) redirect(`/messages/${thread}`);

  const db = await getDb();
  const [threads, unread] = await Promise.all([
    listThreads(db, auth.userId, { limit: 50, offset: 0, includeArchived: false }).then((r) => r.rows),
    unreadCount(db, auth.userId),
  ]);

  return (
    <AppShell displayName={auth.displayName} unread={unread} active="messages">
      <header className="mb-6">
        <p className="label-caps">Conversations</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Messages</h1>
      </header>

      {threads.length === 0 ? (
        <div className="card p-6">
          <p className="text-sm text-[var(--color-ink-secondary)]">
            No conversations yet.
          </p>
          <p className="mt-2 max-w-xl text-sm text-[var(--color-ink-muted)]">
            A conversation here is a closed circle: only the people in it can read it, and
            only they can reply. Nothing is shown as a preview to anybody else.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {threads.map((row) => (
            <li key={row.id}>
              <Link
                href={`/messages/${row.id}`}
                className="card card-interactive block p-4"
              >
                <p className="font-medium">{row.subject ?? 'Conversation'}</p>
                <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
                  {row.participantCount} participant{row.participantCount === 1 ? '' : 's'}
                  {row.isClosed ? ' · closed' : ''} · last message{' '}
                  {new Date(row.lastMessageAt ?? 0).toLocaleDateString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                  })}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}