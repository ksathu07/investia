/**
 * Trust display.
 *
 * The one thing this component must never do is collapse a verification status into a
 * single "verified" boolean, or into a tick. Somebody whose work was checked by an
 * organisation and somebody who typed a sentence into a box are in genuinely different
 * positions, and the difference is the entire product.
 *
 * So every level is rendered distinctly, the level is always spelled out in text as well as
 * colour, and nothing here ever hides the weaker states — a self-reported claim is shown
 * with its real status, not greyed out or omitted. Colour alone would fail a colour-blind
 * reader and a screen reader both; the label is the accessible part.
 */

export const TRUST_LEVELS = [
  'UNVERIFIED',
  'SELF_REPORTED',
  'DOCUMENT_VERIFIED',
  'SOURCE_VERIFIED',
  'MENTOR_VERIFIED',
  'ORGANIZATION_VERIFIED',
  'REJECTED',
] as const;

export type TrustLevel = (typeof TRUST_LEVELS)[number];

/** What each level actually means. Shown on hover and to assistive technology. */
const TRUST_EXPLANATION: Record<TrustLevel, string> = {
  UNVERIFIED: 'Nobody has looked at this. It is a claim with no evidence attached.',
  SELF_REPORTED: 'Your own description of this. Nobody else has checked it.',
  DOCUMENT_VERIFIED:
    'A reviewer examined a document behind this. The weakest level at which somebody other than you has looked.',
  SOURCE_VERIFIED: 'A named external source was checked.',
  MENTOR_VERIFIED: 'A mentor examined this and vouches for it.',
  ORGANIZATION_VERIFIED: 'An organisation examined this and vouches for it.',
  REJECTED: 'A reviewer looked at this and did not accept it.',
};

/** One CSS custom property per level, so colour and meaning cannot drift apart. */
const TRUST_COLOR: Record<TrustLevel, string> = {
  UNVERIFIED: 'var(--color-trust-unverified)',
  SELF_REPORTED: 'var(--color-trust-self)',
  DOCUMENT_VERIFIED: 'var(--color-trust-document)',
  SOURCE_VERIFIED: 'var(--color-trust-source)',
  MENTOR_VERIFIED: 'var(--color-trust-mentor)',
  ORGANIZATION_VERIFIED: 'var(--color-trust-organization)',
  REJECTED: 'var(--color-critical)',
};

const TRUST_LABEL: Record<TrustLevel, string> = {
  UNVERIFIED: 'Unverified',
  SELF_REPORTED: 'Self-reported',
  DOCUMENT_VERIFIED: 'Document checked',
  SOURCE_VERIFIED: 'Source checked',
  MENTOR_VERIFIED: 'Mentor verified',
  ORGANIZATION_VERIFIED: 'Organisation verified',
  REJECTED: 'Not accepted',
};

export function isTrustLevel(value: string): value is TrustLevel {
  return (TRUST_LEVELS as readonly string[]).includes(value);
}

export interface TrustBadgeProps {
  level: string;
  /**
   * What was checked. Shown next to the badge so a level is attached to a subject: "Mentor
   * verified" on its own is a statement about a person; "Mentor verified · API design" is a
   * statement about a claim.
   */
  subject?: string;
  size?: 'sm' | 'md';
}

/**
 * One claim, and how far it has been checked.
 *
 * Rendered as text, not a dot. A dot is decorative; the level is the information.
 */
export function TrustBadge({ level, subject, size = 'sm' }: TrustBadgeProps) {
  // An unknown level is shown as unverified rather than trusted. Defaulting upward would be
  // the dangerous direction to fail in.
  const safeLevel: TrustLevel = isTrustLevel(level) ? level : 'UNVERIFIED';
  const color = TRUST_COLOR[safeLevel];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 ${
        size === 'sm' ? 'py-0.5 text-xs' : 'py-1 text-sm'
      }`}
      style={{
        color,
        borderColor: `color-mix(in oklch, ${color} 45%, transparent)`,
        backgroundColor: `color-mix(in oklch, ${color} 12%, transparent)`,
      }}
      title={TRUST_EXPLANATION[safeLevel]}
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      <span className="font-medium">{TRUST_LABEL[safeLevel]}</span>
      {subject ? <span className="text-[var(--color-ink-muted)]">{subject}</span> : null}
      {/* Spelled out for assistive technology, which cannot infer the level from colour. */}
      <span className="sr-only">. {TRUST_EXPLANATION[safeLevel]}</span>
    </span>
  );
}

export interface ProvenanceSplitProps {
  total: number;
  selfReported: number;
  verified: number;
  rejected?: number;
  /** What is being split, e.g. "skill claims". */
  noun: string;
}

/**
 * The verified / self-reported split.
 *
 * This is the centre of the product and it is the first thing on the dashboard. A bar with
 * no labels, or with one segment colour and the rest grey, reads as "the coloured part is
 * the real one". So: every segment is labelled with its count, the weaker states keep their
 * own colour, and the sentence underneath says the proportion in words.
 */
export function ProvenanceSplit({
  total,
  selfReported,
  verified,
  rejected = 0,
  noun,
}: ProvenanceSplitProps) {
  const segments = [
    { key: 'verified', count: verified, color: 'var(--color-trust-mentor)', label: 'checked by somebody else' },
    { key: 'self', count: selfReported, color: 'var(--color-trust-self)', label: "your own claim" },
    { key: 'rejected', count: rejected, color: 'var(--color-critical)', label: 'not accepted' },
  ].filter((segment) => segment.count > 0);

  if (total === 0) {
    return (
      <p className="text-sm text-[var(--color-ink-muted)]">
        No {noun} yet. Nothing here is claimed, so nothing here is checked.
      </p>
    );
  }

  return (
    <div>
      <div
        className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--color-surface-3)]"
        role="img"
        aria-label={segments
          .map((segment) => `${segment.count} ${noun} — ${segment.label}`)
          .join('; ')}
      >
        {segments.map((segment) => (
          <div
            key={segment.key}
            style={{
              width: `${(segment.count / total) * 100}%`,
              backgroundColor: segment.color,
            }}
          />
        ))}
      </div>

      {/*
        The visible list below already carries every label, and the bar's `role="img"` name
        repeats them for anyone who cannot see the segments. An earlier version added a
        third copy as an `sr-only` term, which made a screen reader announce each label
        three times. One definition list, one copy of each label, and the bar's name for the
        visual summary.
      */}
      <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {segments.map((segment) => (
          <div key={segment.key} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rounded-full"
              style={{ backgroundColor: segment.color }}
            />
            <dd className="tabular font-medium">{segment.count}</dd>
            <dt className="text-[var(--color-ink-muted)]">{segment.label}</dt>
          </div>
        ))}
      </dl>

      <p className="mt-2 text-xs text-[var(--color-ink-muted)]">
        {verified === 0
          ? `None of these ${noun} has been checked by anybody else yet.`
          : `${verified} of ${total} ${noun} ${verified === 1 ? 'has' : 'have'} been checked by somebody else.`}
      </p>
    </div>
  );
}

/**
 * The sentence that must accompany any generated or derived number.
 *
 * Every figure on this platform that came out of a model has a limitation attached, and the
 * limitation travels with the figure rather than living in a help page nobody opens. It is a
 * component rather than a string so it cannot be left off by accident — a bare percentage
 * with no caveat is the failure mode this whole repository has been arguing against since
 * Phase 0.
 */
export function LimitationNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-2 flex gap-2 text-xs leading-relaxed text-[var(--color-ink-muted)]">
      <span aria-hidden="true" className="shrink-0 select-none">
        ↳
      </span>
      <span>{children}</span>
    </p>
  );
}

/**
 * "Not measured" versus "measured as nothing".
 *
 * A dimension with no data is a different fact from a dimension that measured zero, and
 * rendering both as `—` or both as `0` is how a platform ends up implying somebody lacks a
 * capability nobody ever looked for.
 */
export function Unmeasured({ reason = 'nothing recorded to measure this' }: { reason?: string }) {
  return (
    <span className="text-[var(--color-ink-faint)]" title={reason}>
      Not measured
      <span className="sr-only">. There is {reason}.</span>
    </span>
  );
}