import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getRequestContext } from '@/server/auth/session';
import { getDb } from '@/server/db/client';
import { getThread, listParticipants, listThreads } from '@/server/modules/messaging/service';
import { MessageComposer } from '@/components/message-composer';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'Messages',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * One conversation.
 *
 * There is no way to name another person's thread in the URL and read it. `listThreads` and
 * `getThread` both filter on participation *inside the query*, so a stranger who guesses an
 * id gets a 404 rather than a conversation — a 403 would confirm it is real, which is the
 * one thing a closed circle is meant to prevent.
 *
 * A removed message renders as a marker with the reason. Dropping it silently would leave
 * every participant wondering whether the system lost it or somebody was hidden from them,
 * and both suspicions are corrosive.
 */

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ thread?: string }>;
}

export default async function ThreadPage({ params, searchParams }: PageProps) {
  const auth = await getRequestContext();
  if (!auth) redirect('/login');

  const { id } = await params;
  const { thread } = await searchParams;
  const db = await getDb();

  // Swallowing the error here is deliberate: a thread the caller is not in is a 404 page,
  // not an error page that says "you are not allowed to view this thread".
  const found = await getThread(db, auth.userId, id, { limit: 100, offset: 0 }).catch(() => null);
  if (!found) notFoundLike();

  const [participants, threads] = await Promise.all([
    listParticipants(db, auth.userId, id),
    listThreads(db, auth.userId, { limit: 30, offset: 0, includeArchived: false }).then((r) => r.rows),
  ]);

  return (
    <AppShell displayName={auth.displayName} active="messages">
      <div className="grid gap-6 lg:grid-cols-4">
        <nav aria-label="Your conversations" className="lg:col-span-1">
          <h1 className="text-sm font-semibold">Conversations</h1>
          {threads.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
              None yet. A conversation starts when somebody includes you in one.
            </p>
          ) : (
            <ul className="mt-3 space-y-1">
              {threads.map((row) => (
                <li key={row.id}>
                  <Link
                    href={`/messages?thread=${row.id}`}
                    aria-current={row.id === thread ? 'page' : undefined}
                    className={`block rounded-md px-3 py-2 text-sm transition ${
                      row.id === thread
                        ? 'bg-[var(--color-surface-2)] text-[var(--color-ink-primary)]'
                        : 'text-[var(--color-ink-secondary)] hover:bg-[var(--color-surface-1)]'
                    }`}
                  >
                    <span className="block truncate">{row.subject ?? 'Conversation'}</span>
                    {row.isClosed ? (
                      <span className="text-xs text-[var(--color-ink-faint)]">Closed</span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </nav>

        <section aria-labelledby="thread-heading" className="lg:col-span-3">
          <h2 id="thread-heading" className="text-sm font-semibold">
            {found.thread.subject ?? 'Conversation'}
          </h2>
          <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
            {participants.length} participant{participants.length === 1 ? '' : 's'}. Only they
            can see this.
          </p>

          {found.thread.isClosed ? (
            <p className="mt-4 rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-surface-1)] p-3 text-sm text-[var(--color-ink-secondary)]">
              This conversation is closed. Closed means finished — it does not delete
              anything, and replies cannot be added.
            </p>
          ) : null}

          <ol className="mt-5 space-y-3">
            {found.messages.map((message) => (
              <li
                key={message.id}
                className={
                  message.senderId === auth.userId ? 'flex justify-end' : 'flex justify-start'
                }
              >
                <div
                  className={`max-w-[80%] rounded-lg px-3.5 py-2.5 text-sm ${
                    message.senderId === auth.userId
                      ? 'bg-[var(--color-surface-2)] text-[var(--color-ink-primary)]'
                      : 'border border-[var(--color-border-subtle)] text-[var(--color-ink-secondary)]'
                  }`}
                >
                  {message.isRemoved ? (
                    // The row survives so the thread reads as "removed by a moderator".
                    // Silently dropping content makes every participant wonder whether the
                    // system lost it or somebody was hidden from them.
                    <p className="text-xs italic text-[var(--color-ink-faint)]">
                      This message was removed by a moderator
                      {message.removedReason ? `: ${message.removedReason}` : '.'}
                    </p>
                  ) : (
                    <p className="whitespace-pre-wrap">{message.body}</p>
                  )}
                  <p className="mt-1 text-[0.625rem] text-[var(--color-ink-faint)]">
                    {new Date(message.createdAt).toLocaleString('en-GB', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          {found.messages.length === 0 ? (
            <p className="mt-5 text-sm text-[var(--color-ink-muted)]">No messages yet.</p>
          ) : null}

          {found.thread.isClosed ? null : <MessageComposer threadId={id} />}

          <div className="mt-6 flex gap-4 border-t border-[var(--color-border-subtle)] pt-4 text-xs">
            <form action={`/api/messages/${id}`} method="post">
              <button className="text-[var(--color-ink-muted)] underline underline-offset-4">
                Close conversation
              </button>
            </form>
            <form action={`/api/messages/${id}`} method="post">
              {/* Archive hides it for this participant only. Close ends it for everybody. */}
              <button className="text-[var(--color-ink-muted)] underline underline-offset-4">
                Hide for me
              </button>
            </form>
          </div>
        </section>
      </div>
    </AppShell>
  );
}

/**
 * `notFound()` inside a catch would be confusing here, and the behaviour we want is the
 * same: a stranger guessing an id gets exactly the page an id that does not exist gets.
 */
function notFoundLike(): never {
  redirect('/messages');
}