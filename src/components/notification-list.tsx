'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * The notification inbox.
 *
 * Marking read is explicit and reversible in effect: reading the list is what clears the
 * unread state, not opening each item. That matches what "read" means everywhere else a
 * person has been, and it means the badge reflects attention rather than a click-through
 * rate.
 */

export interface NotificationView {
  id: string;
  key: string;
  title: string;
  body: string;
  actionUrl: string | null;
  readAt: Date | string | null;
  createdAt: Date | string;
}

const KIND_LABEL: Record<string, string> = {
  verification: 'Verification',
  mentorship: 'Mentorship',
  support: 'Support',
  opportunity: 'Opportunity',
  message: 'Message',
  document: 'Document',
  report: 'Report',
};

export function NotificationList({ notifications }: { notifications: NotificationView[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const unread = notifications.filter((row) => row.readAt === null);
  const read = notifications.filter((row) => row.readAt !== null);

  async function markAllRead() {
    setBusy(true);
    await fetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-csrf-token': readCsrfToken() },
      body: JSON.stringify({ ids: unread.map((row) => row.id) }),
    }).catch(() => undefined);
    setBusy(false);
    router.refresh();
  }

  if (notifications.length === 0) {
    return (
      <p className="mt-4 text-sm text-[var(--color-ink-muted)]">
        Nothing here. You will be told when something happens that involves you.
      </p>
    );
  }

  return (
    <>
      {unread.length > 0 ? (
        <button
          type="button"
          onClick={markAllRead}
          disabled={busy}
          className="mt-3 text-xs text-[var(--color-accent)] underline underline-offset-4 disabled:opacity-50"
        >
          Mark all {unread.length} as read
        </button>
      ) : null}

      <ul className="mt-4 space-y-2">
        {[...unread, ...read].map((row) => (
          <li
            key={row.id}
            className={`card p-4 ${row.readAt === null ? 'border-[var(--color-accent-muted)]' : ''}`}
          >
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm font-medium">
                {row.readAt === null ? (
                  <span className="mr-2 inline-block size-1.5 rounded-full bg-[var(--color-accent)]" aria-hidden="true" />
                ) : null}
                {row.title}
              </p>
              <time dateTime={String(row.createdAt)} className="tabular shrink-0 text-xs text-[var(--color-ink-faint)]">
                {new Date(row.createdAt).toLocaleDateString('en-GB', {
                  day: '2-digit',
                  month: 'short',
                })}
              </time>
            </div>
            <p className="mt-1 text-sm text-[var(--color-ink-secondary)]">{row.body}</p>
            <p className="mt-2 text-xs text-[var(--color-ink-faint)]">
              {KIND_LABEL[row.key.split('.')[0] ?? ''] ?? row.key.split('.')[0]}
              {row.actionUrl ? (
                <a href={row.actionUrl} className="ml-2 text-[var(--color-accent)] underline underline-offset-4">
                  Open
                </a>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

function readCsrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)investio_csrf=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : '';
}